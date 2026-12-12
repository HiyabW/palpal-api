/**
 * @fileoverview Feed ranking: the Mongo aggregation pipeline that filters candidates (both ways)
 * and ranks them by compatibility plus activity bonuses (`buildFeedPipeline`), `computeScore` for
 * listings, and response formatting. Scoring rules live in `compatibility.js`.
 */

const { ObjectId } = require('mongodb')
const { FEED_MAX_METERS, userPoint } = require('./neighborhoods')
const { moveInMatchFilter } = require('./moveIn')
const {
    buildCompatibilityExpression,
    computeCompatibility,
    dealbreakerFilter,
    mutualMatchStage,
} = require('./compatibility')
const { publicSocialConnections } = require('./socialOAuth')
const { hideBrokenIntegrations } = require('./integrationVisibility')
const { sortImagesByOrder } = require('./imageOrder')

/**
 * Account never shown in any feed.
 */
const EXCLUDED_USER_ID = new ObjectId('673eed0fd24e7b1c05d6616e')

const PLURAL_TO_SINGULAR_GENDER = {
    Women: 'Woman',
    Men: 'Man',
    'Non binary': 'Non binary',
}

/**
 * Maps plural gender preferences ("Women") to the singular values stored on users ("Woman").
 * @param genderPreferences - Viewer's gender preferences.
 * @returns Gender values to match.
 */
function mapGenderPreferences(genderPreferences = []) {
    return genderPreferences.map((gender) => PLURAL_TO_SINGULAR_GENDER[gender] || gender)
}

/**
 * Age in whole years on a given day.
 * @param today - Reference date.
 * @param birthday - Date of birth.
 * @returns The age.
 */
function getAge(today, birthday) {
    const birthDate = new Date(birthday)
    let age = today.getFullYear() - birthDate.getFullYear()
    const monthDiff = today.getMonth() - birthDate.getMonth()

    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
        age--
    }

    return age
}

/**
 * Same local calendar day a number of years earlier, clamped to the month's last day (Feb 29).
 * @param today - Reference date.
 * @param years - Years to subtract.
 * @returns The shifted date.
 */
function subtractLocalYears(today, years) {
    const year = today.getFullYear() - years
    const month = today.getMonth()
    const day = today.getDate()
    const shifted = new Date(year, month, day)
    if (shifted.getMonth() !== month) {
        return new Date(year, month + 1, 0)
    }
    return shifted
}

/**
 * Local midnight of a date.
 * @param date - Date.
 * @returns A new date at 00:00 local time.
 */
function startOfLocalDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

/**
 * Last millisecond of a date's local day.
 * @param date - Date.
 * @returns A new date at 23:59:59.999 local time.
 */
function endOfLocalDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999)
}

/**
 * Hard feed filter on birthdays: keeps candidates whose age (by the same calendar math as
 * {@link getAge}) falls within the viewer's `agePreferences`.
 * @param currUser - Viewing user.
 * @param today - Reference date.
 * @returns A Mongo filter on `age`, or an empty filter without a valid range.
 */
function ageMatchFilter(currUser, today = new Date()) {
    const range = Array.isArray(currUser?.agePreferences) ? currUser.agePreferences[0] : null
    const min = Number(range?.min)
    const max = Number(range?.max)
    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) return {}

    const oldestIncluded = subtractLocalYears(today, max + 1)
    oldestIncluded.setDate(oldestIncluded.getDate() + 1)

    return {
        age: {
            $gte: startOfLocalDay(oldestIncluded),
            $lte: endOfLocalDay(subtractLocalYears(today, min)),
        },
    }
}

/**
 * Compatibility of a candidate for the viewer, 0–100 (see `compatibility.js`). Used by listings;
 * the feed computes the same score in Mongo.
 * @param currUser - Viewing user.
 * @param candidate - Candidate user.
 * @returns The compatibility score.
 */
function computeScore(currUser, candidate) {
    return computeCompatibility(currUser, candidate)
}

/**
 * Restricts the feed to verified users when the viewer opted in.
 * @param currUser - Viewing user.
 * @returns A Mongo filter.
 */
function verifiedMatchFilter(currUser) {
    if (currUser?.verifiedOnly !== true) return {}
    return { isVerified: true }
}

/**
 * Account and contact fields other people's feeds must never receive (KAN-186).
 * Aggregations ignore select:false, so they are excluded here explicitly.
 */
const PRIVATE_FEED_FIELDS = Object.fromEntries(
    [
        'password',
        'phone',
        'phoneVerifiedAt',
        'pendingEmail',
        'emailChangeTokenHash',
        'emailChangeExpiresAt',
        'instagramBioChallenge',
        'identityVerifiedAt',
        'verifiedOnly',
        'theme',
        'lastActiveAt',
        'location',
    ].map((field) => [field, 0])
)

/**
 * Cards per feed page (KAN-191). The client asks for the next page when its stack runs low.
 */
const FEED_PAGE_SIZE = 30

/**
 * Rank bonus for someone who already liked the viewer: a like back is an instant match.
 */
const LIKED_YOU_BOOST = 8

/**
 * Rank bonus for recent activity, so live people come before dormant ones.
 */
const ACTIVE_RECENT_BOOST = 5
const ACTIVE_RECENT_DAYS = 3
const ACTIVE_WEEKS_BOOST = 2.5
const ACTIVE_WEEKS_DAYS = 14

/**
 * Rank bonus for new members, so fresh profiles get seen before they have any signal.
 */
const NEW_MEMBER_BOOST = 3
const NEW_MEMBER_DAYS = 14

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The moment a number of days before a date.
 * @param date - Reference date.
 * @param days - Days back.
 * @returns The earlier date.
 */
function daysBefore(date, days) {
    return new Date(date.getTime() - days * DAY_MS)
}

/**
 * Gender filter for the viewer's own preferences; no preferences means everyone.
 * @param currUser - Viewing user.
 * @returns A Mongo filter on `gender`.
 */
function genderMatchFilter(currUser) {
    const genders = mapGenderPreferences(currUser.genderPreferences || [])
    return genders.length > 0 ? { gender: { $in: genders } } : {}
}

/**
 * Mongo expression for the rank bonuses on top of compatibility: liked you, activity, new member.
 * @param today - Reference date.
 * @param likedMeIds - Ids of people who already liked the viewer.
 * @returns The bonus expression.
 */
function buildRankBoostExpression(today, likedMeIds) {
    const joined = { $ifNull: ['$joinedAt', '$createdAt'] }
    return {
        $add: [
            { $cond: [{ $in: ['$_id', likedMeIds] }, LIKED_YOU_BOOST, 0] },
            {
                $switch: {
                    branches: [
                        { case: { $gte: ['$lastActiveAt', daysBefore(today, ACTIVE_RECENT_DAYS)] }, then: ACTIVE_RECENT_BOOST },
                        { case: { $gte: ['$lastActiveAt', daysBefore(today, ACTIVE_WEEKS_DAYS)] }, then: ACTIVE_WEEKS_BOOST },
                    ],
                    default: 0,
                },
            },
            { $cond: [{ $gte: [joined, daysBefore(today, NEW_MEMBER_DAYS)] }, NEW_MEMBER_BOOST, 0] },
        ],
    }
}

/**
 * Builds the feed aggregation (KAN-190, KAN-191): nearby candidates who pass the viewer's
 * filters, accept the viewer back (gender, age, move-in), clear the dealbreakers and are not in
 * `extraExcludedIds` (blocked, swiped, already in the stack), ranked by compatibility plus small
 * activity bonuses with a stable tiebreak. Returns one page; photos are looked up for that page only.
 * @param currUser - Viewing user.
 * @param today - Reference date.
 * @param extraExcludedIds - More user ids to exclude (blocked, swiped, already shown).
 * @param options - Ranking signals and paging.
 * @param options.likedMeIds - Ids of people who already liked the viewer.
 * @param options.pageSize - Cards per page; one extra row is fetched to tell if more remain.
 * @returns The aggregation pipeline.
 */
function buildFeedPipeline(
    currUser,
    today = new Date(),
    extraExcludedIds = [],
    { likedMeIds = [], pageSize = FEED_PAGE_SIZE } = {}
) {
    const currUserId = currUser._id
    const point = userPoint(currUser)
    if (!point) return [{ $match: { _id: null } }]

    const viewerAge = currUser.age ? getAge(today, currUser.age) : null
    const candidateQuery = {
        _id: {
            $nin: [EXCLUDED_USER_ID, currUserId, ...extraExcludedIds],
        },
        email: { $ne: currUser.email },
        ...genderMatchFilter(currUser),
        ...moveInMatchFilter(currUser, today),
        ...ageMatchFilter(currUser, today),
        ...verifiedMatchFilter(currUser),
        ...dealbreakerFilter(currUser),
    }

    return [
        {
            $geoNear: {
                near: { type: 'Point', coordinates: [point.lng, point.lat] },
                // Explicit key: databases that still have the old single-field geo index next to
                // the compound one would otherwise reject $geoNear as ambiguous.
                key: 'location',
                distanceField: 'distanceMeters',
                maxDistance: FEED_MAX_METERS,
                spherical: true,
                query: candidateQuery,
            },
        },
        mutualMatchStage(currUser, Number.isFinite(viewerAge) ? viewerAge : null),
        { $addFields: { compatibility: buildCompatibilityExpression(currUser) } },
        { $addFields: { score: { $add: ['$compatibility', buildRankBoostExpression(today, likedMeIds)] } } },
        { $sort: { score: -1, lastActiveAt: -1, _id: 1 } },
        { $limit: pageSize + 1 },
        {
            $lookup: {
                from: 'images',
                let: { ownerId: '$_id' },
                pipeline: [
                    { $match: { $expr: { $eq: ['$owner', '$$ownerId'] } } },
                    { $sort: { order: 1, _id: 1 } },
                ],
                as: 'userImages',
            },
        },
        {
            $project: {
                distanceMeters: 0,
                compatibility: 0,
                ...PRIVATE_FEED_FIELDS,
            },
        },
    ]
}

/**
 * Shapes one page of ranked candidates into the feed response keyed by email.
 * @param candidates - Aggregation results (up to one more than the page size).
 * @param pageSize - Cards per page.
 * @returns Users, `[email, score]` pairs, sorted images, and whether another page exists.
 */
function formatFeedResponse(candidates, pageSize = FEED_PAGE_SIZE) {
    const compatibleUsers = {}
    const scoring = []
    const images = {}

    for (const candidate of candidates.slice(0, pageSize)) {
        const { score, userImages, instagramBioChallenge, ...user } = candidate
        compatibleUsers[user.email] = hideBrokenIntegrations({
            ...user,
            socialConnections: publicSocialConnections(user),
        })
        scoring.push([user.email, score])
        images[user.email] = sortImagesByOrder(userImages)
    }

    return { compatibleUsers, scoring, images, hasMore: candidates.length > pageSize }
}

module.exports = {
    EXCLUDED_USER_ID,
    FEED_PAGE_SIZE,
    ageMatchFilter,
    buildFeedPipeline,
    verifiedMatchFilter,
    computeScore,
    formatFeedResponse,
    getAge,
    mapGenderPreferences,
}
