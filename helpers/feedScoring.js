/**
 * @fileoverview Feed ranking: the Mongo aggregation pipeline that filters and scores candidates
 * (`buildFeedPipeline` / `buildScoreExpression`), its JS twin `computeScore` used for listings,
 * and response formatting. Keep the pipeline and `computeScore` weights in sync.
 */

const { ObjectId } = require('mongodb')
const {
    FEED_MAX_METERS,
    locationPoints,
    locationScoreExpression,
    userPoint,
} = require('./neighborhoods')
const {
    moveInMatchFilter,
    moveInScore,
    normalizeFlexibility,
} = require('./moveIn')
const { publicSocialConnections } = require('./socialOAuth')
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
 * Whether two arrays share any item.
 * @param arr1 - First array.
 * @param arr2 - Second array.
 * @returns True when they overlap.
 */
function hasOverlap(arr1 = [], arr2 = []) {
    return arr1.some((item) => arr2.includes(item))
}

/**
 * Scores a candidate for the viewer in JS, mirroring {@link buildScoreExpression}: age, budget,
 * move-in, lease type, lifestyle matches, shared hobbies and location.
 * @param currUser - Viewing user.
 * @param candidate - Candidate user.
 * @param today - Reference date.
 * @returns The compatibility score.
 */
function computeScore(currUser, candidate, today = new Date()) {
    let score = 0
    const currUserBudgetMax = currUser.budget[0].max
    const userBudgetMax = candidate.budget[0].max
    const userAge = getAge(today, candidate.age)

    if (userAge >= currUser.agePreferences[0].min && userAge <= currUser.agePreferences[0].max) {
        score += 5
    }
    if (Math.abs(currUserBudgetMax - userBudgetMax) <= 200) {
        score += 5
    }
    score += moveInScore(currUser, candidate.expectedMoveOut)
    if (hasOverlap(currUser.leaseType, candidate.leaseType)) {
        score += 5
    }
    if (currUser.cleanlinessPreferences === candidate.cleanlinessPreferences) {
        score += 3
    }
    if (currUser.guestPreferences === candidate.guestPreferences) {
        score += 3
    }
    if (currUser.petPreferences === candidate.petPreferences) {
        score += 3
    }
    if (currUser.smokerPreferences === candidate.smokerPreferences) {
        score += 3
    }

    const hobbies = currUser.hobbies || []
    const candidateHobbies = candidate.hobbies || []
    for (let i = 0; i < hobbies.length; ++i) {
        for (let j = 0; j < candidateHobbies.length; ++j) {
            if (candidateHobbies[j] === hobbies[i]) {
                score += 1
            }
        }
    }

    score += locationPoints(currUser, candidate)

    return score
}

/**
 * Mongo expression twin of `moveInScore` for the viewer's move-in window.
 * @param currUser - Viewing user.
 * @returns The expression, or 0 when the viewer has no move-in date.
 */
function buildMoveInScoreExpression(currUser) {
    const preferred = currUser.expectedMoveOut
        ? new Date(currUser.expectedMoveOut)
        : null
    if (!preferred || !Number.isFinite(preferred.getTime())) {
        return 0
    }

    const flex = normalizeFlexibility(currUser.moveInFlexibilityMonths)
    const preferredYear = preferred.getUTCFullYear()
    const preferredMonth = preferred.getUTCMonth() + 1
    const preferredDay = preferred.getUTCDate()

    const monthDeltaExpr = {
        $abs: {
            $add: [
                {
                    $multiply: [
                        {
                            $subtract: [
                                { $year: '$expectedMoveOut' },
                                preferredYear,
                            ],
                        },
                        12,
                    ],
                },
                {
                    $subtract: [{ $month: '$expectedMoveOut' }, preferredMonth],
                },
            ],
        },
    }

    if (flex === 0) {
        return {
            $cond: [
                {
                    $and: [
                        { $eq: [{ $year: '$expectedMoveOut' }, preferredYear] },
                        { $eq: [{ $month: '$expectedMoveOut' }, preferredMonth] },
                        { $eq: [{ $dayOfMonth: '$expectedMoveOut' }, preferredDay] },
                    ],
                },
                5,
                0,
            ],
        }
    }

    return {
        $cond: [
            { $gt: [monthDeltaExpr, flex] },
            0,
            {
                $cond: [
                    { $eq: [monthDeltaExpr, 0] },
                    5,
                    {
                        $max: [
                            1,
                            {
                                $round: [
                                    {
                                        $divide: [
                                            {
                                                $multiply: [
                                                    5,
                                                    { $subtract: [flex, monthDeltaExpr] },
                                                ],
                                            },
                                            flex,
                                        ],
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
        ],
    }
}

/**
 * Mongo expression that scores each candidate document for the viewer.
 * @param currUser - Viewing user.
 * @returns The `$add` score expression.
 */
function buildScoreExpression(currUser) {
    const currUserBudgetMax = currUser.budget[0].max
    const ageMin = currUser.agePreferences[0].min
    const ageMax = currUser.agePreferences[0].max
    const currUserLeaseType = currUser.leaseType || []
    const currUserHobbies = currUser.hobbies || []

    return {
        $add: [
            {
                $cond: [
                    {
                        $and: [
                            { $gte: ['$userAge', ageMin] },
                            { $lte: ['$userAge', ageMax] },
                        ],
                    },
                    5,
                    0,
                ],
            },
            {
                $let: {
                    vars: { firstBudget: { $arrayElemAt: ['$budget', 0] } },
                    in: {
                        $cond: [
                            {
                                $lte: [
                                    {
                                        $abs: {
                                            $subtract: [
                                                currUserBudgetMax,
                                                { $ifNull: ['$$firstBudget.max', 0] },
                                            ],
                                        },
                                    },
                                    200,
                                ],
                            },
                            5,
                            0,
                        ],
                    },
                },
            },
            buildMoveInScoreExpression(currUser),
            {
                $cond: [
                    {
                        $gt: [
                            { $size: { $setIntersection: [{ $ifNull: ['$leaseType', []] }, currUserLeaseType] } },
                            0,
                        ],
                    },
                    5,
                    0,
                ],
            },
            {
                $cond: [
                    { $eq: ['$cleanlinessPreferences', currUser.cleanlinessPreferences] },
                    3,
                    0,
                ],
            },
            {
                $cond: [
                    { $eq: ['$guestPreferences', currUser.guestPreferences] },
                    3,
                    0,
                ],
            },
            {
                $cond: [
                    { $eq: ['$petPreferences', currUser.petPreferences] },
                    3,
                    0,
                ],
            },
            {
                $cond: [
                    { $eq: ['$smokerPreferences', currUser.smokerPreferences] },
                    3,
                    0,
                ],
            },
            {
                $sum: {
                    $map: {
                        input: currUserHobbies,
                        as: 'currHobby',
                        in: {
                            $size: {
                                $filter: {
                                    input: { $ifNull: ['$hobbies', []] },
                                    as: 'candidateHobby',
                                    cond: { $eq: ['$$candidateHobby', '$$currHobby'] },
                                },
                            },
                        },
                    },
                },
            },
        ],
    }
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
 * Builds the feed aggregation: nearby candidates passing the hard filters (gender, move-in,
 * age, verification, not blocked or already swiped), with images, ranked by score.
 * @param currUser - Viewing user.
 * @param today - Reference date.
 * @param extraExcludedIds - More user ids to exclude (e.g. blocked users).
 * @returns The aggregation pipeline.
 */
function buildFeedPipeline(currUser, today = new Date(), extraExcludedIds = []) {
    const genderPreferences = mapGenderPreferences(currUser.genderPreferences)
    const currUserId = currUser._id
    const point = userPoint(currUser)
    const candidateQuery = {
        gender: { $in: genderPreferences },
        _id: {
            $nin: [EXCLUDED_USER_ID, currUserId, ...extraExcludedIds],
        },
        email: { $ne: currUser.email },
        ...moveInMatchFilter(currUser, today),
        ...ageMatchFilter(currUser, today),
        ...verifiedMatchFilter(currUser),
    }
    const firstStage = point
        ? {
            $geoNear: {
                near: { type: 'Point', coordinates: [point.lng, point.lat] },
                distanceField: 'distanceMeters',
                maxDistance: FEED_MAX_METERS,
                spherical: true,
                query: candidateQuery,
            },
        }
        : { $match: { _id: null } }

    return [
        firstStage,
        {
            $lookup: {
                from: 'matches',
                let: { candidateId: '$_id' },
                pipeline: [
                    {
                        $match: {
                            $expr: {
                                $and: [
                                    { $eq: ['$from', currUserId] },
                                    { $eq: ['$to', '$$candidateId'] },
                                ],
                            },
                        },
                    },
                    { $limit: 1 },
                ],
                as: 'existingMatch',
            },
        },
        { $match: { existingMatch: { $size: 0 } } },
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
            $addFields: {
                userAge: {
                    $let: {
                        vars: {
                            yearDiff: { $subtract: [{ $year: today }, { $year: '$age' }] },
                            monthDiff: { $subtract: [{ $month: today }, { $month: '$age' }] },
                            dayDiff: { $subtract: [{ $dayOfMonth: today }, { $dayOfMonth: '$age' }] },
                        },
                        in: {
                            $cond: {
                                if: {
                                    $or: [
                                        { $lt: ['$$monthDiff', 0] },
                                        {
                                            $and: [
                                                { $eq: ['$$monthDiff', 0] },
                                                { $lt: ['$$dayDiff', 0] },
                                            ],
                                        },
                                    ],
                                },
                                then: { $subtract: ['$$yearDiff', 1] },
                                else: '$$yearDiff',
                            },
                        },
                    },
                },
            },
        },
        {
            $addFields: {
                score: {
                    $add: [
                        buildScoreExpression(currUser),
                        locationScoreExpression(currUser.neighborhoodId),
                    ],
                },
            },
        },
        { $sort: { score: -1 } },
        {
            $project: {
                existingMatch: 0,
                userAge: 0,
                distanceMeters: 0,
                ...PRIVATE_FEED_FIELDS,
            },
        },
    ]
}

/**
 * Shapes ranked candidates into the feed response keyed by email.
 * @param candidates - Aggregation results.
 * @returns Users, `[email, score]` pairs and sorted images.
 */
function formatFeedResponse(candidates) {
    const compatibleUsers = {}
    const scoring = []
    const images = {}

    for (const candidate of candidates) {
        const { score, userImages, instagramBioChallenge, ...user } = candidate
        compatibleUsers[user.email] = {
            ...user,
            socialConnections: publicSocialConnections(user),
        }
        scoring.push([user.email, score])
        images[user.email] = sortImagesByOrder(userImages)
    }

    return { compatibleUsers, scoring, images }
}

module.exports = {
    EXCLUDED_USER_ID,
    ageMatchFilter,
    buildFeedPipeline,
    verifiedMatchFilter,
    computeScore,
    formatFeedResponse,
    getAge,
    mapGenderPreferences,
}
