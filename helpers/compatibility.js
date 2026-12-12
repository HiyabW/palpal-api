/**
 * @fileoverview Roommate compatibility (KAN-190). Each factor is defined once as a JS scorer and
 * as its Mongo expression twin, so `computeScore` and the feed pipeline always agree. Also holds
 * the two-sided hard filters (the candidate must accept the viewer too) and the dealbreakers.
 */

const { FEED_MAX_METERS, haversineMiles, userPoint } = require('./neighborhoods')
const { calendarMonthDelta, isSameCalendarDay, normalizeFlexibility } = require('./moveIn')

const METERS_PER_MILE = 1609.344

/**
 * Points per factor at a perfect fit. They add up to 100, so a score reads as a percentage.
 */
const WEIGHTS = Object.freeze({
    budget: 20,
    moveIn: 15,
    location: 12,
    cleanliness: 12,
    guests: 10,
    hobbies: 10,
    smoker: 8,
    pets: 8,
    lease: 5,
})

/**
 * Fit given when either side has not answered, so new or sparse profiles sit mid-pack.
 */
const NEUTRAL_FIT = 0.5

/**
 * Fit when one side answered "Don't care" and the other gave a firm answer.
 */
const WILDCARD_FIT = 0.75

/**
 * Midpoint budgets this far apart (as a share of the larger one) fit 0.
 */
const BUDGET_ZERO_FIT_GAP = 0.4

/**
 * Non-overlapping budgets further apart than this share of the larger max are a dealbreaker.
 */
const BUDGET_DEALBREAKER_GAP = 0.15

/**
 * Hobbies counted per person, and shared hobbies needed for a full hobby fit.
 */
const HOBBY_CAP = 4
const HOBBY_FULL_MATCH = 3

const CLEANLINESS_LEVELS = ['Not Important', 'Somewhat Important', 'Very Important']
const GUEST_LEVELS = ['Never', 'Sometimes', 'Very Often']
const YES = 'Yes'
const NO = 'No'
const DONT_CARE = "Don't care"
const YES_NO_ANSWERS = [YES, NO, DONT_CARE]

const SINGULAR_TO_PLURAL_GENDER = {
    Woman: 'Women',
    Man: 'Men',
    'Non binary': 'Non binary',
}

/**
 * A finite number, or null. Strict on type so it matches Mongo's `$isNumber`.
 * @param value - Raw value.
 * @returns The number or null.
 */
function finiteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * A user's budget as a sane `{ min, max }`; a missing or bad min collapses to the max.
 * @param user - User document.
 * @returns The range, or null when there is no usable max.
 */
function budgetRange(user) {
    const first = Array.isArray(user?.budget) ? user.budget[0] : null
    const max = finiteNumber(first?.max)
    if (max === null || max <= 0) return null
    const min = finiteNumber(first?.min)
    return { min: min !== null && min >= 0 && min <= max ? min : max, max }
}

/**
 * Budget fit from how close the two budgets' midpoints are.
 * @param viewer - Viewing user.
 * @param candidate - Candidate user.
 * @returns Fit from 0 to 1.
 */
function budgetFit(viewer, candidate) {
    const a = budgetRange(viewer)
    const b = budgetRange(candidate)
    if (!a || !b) return NEUTRAL_FIT
    const midA = (a.min + a.max) / 2
    const midB = (b.min + b.max) / 2
    const relativeGap = Math.abs(midA - midB) / Math.max(midA, midB)
    return Math.max(0, 1 - relativeGap / BUDGET_ZERO_FIT_GAP)
}

/**
 * Move-in fit: same day or month is perfect, falling to 0 just past the viewer's flexibility.
 * @param viewer - Viewing user.
 * @param candidate - Candidate user.
 * @returns Fit from 0 to 1.
 */
function moveInFit(viewer, candidate) {
    const delta = calendarMonthDelta(viewer?.expectedMoveOut, candidate?.expectedMoveOut)
    if (!Number.isFinite(delta)) return NEUTRAL_FIT
    if (isSameCalendarDay(viewer.expectedMoveOut, candidate.expectedMoveOut)) return 1
    const flex = normalizeFlexibility(viewer.moveInFlexibilityMonths)
    return Math.max(0, 1 - delta / (flex + 1))
}

/**
 * Location fit: same neighborhood is perfect, otherwise falls off linearly to the feed radius.
 * @param viewer - Viewing user.
 * @param candidate - Candidate user.
 * @returns Fit from 0 to 1.
 */
function locationFit(viewer, candidate) {
    if (viewer?.neighborhoodId && viewer.neighborhoodId === candidate?.neighborhoodId) return 1
    const origin = userPoint(viewer)
    const target = userPoint(candidate)
    if (!origin || !target) return NEUTRAL_FIT
    const meters = haversineMiles(origin.lat, origin.lng, target.lat, target.lng) * METERS_PER_MILE
    return Math.max(0, 1 - meters / FEED_MAX_METERS)
}

/**
 * Fit on an ordered scale: same answer is perfect, one step apart is half, opposite ends are 0.
 * @param levels - Answers from low to high.
 * @param a - First answer.
 * @param b - Second answer.
 * @returns Fit from 0 to 1.
 */
function ordinalFit(levels, a, b) {
    const i = levels.indexOf(a)
    const j = levels.indexOf(b)
    if (i < 0 || j < 0) return NEUTRAL_FIT
    return 1 - Math.abs(i - j) / (levels.length - 1)
}

/**
 * Fit on a Yes / No / "Don't care" question, where "Don't care" accepts either answer.
 * @param a - First answer.
 * @param b - Second answer.
 * @returns Fit from 0 to 1 (0 means a Yes/No clash, which the feed filters out).
 */
function yesNoFit(a, b) {
    if (!YES_NO_ANSWERS.includes(a) || !YES_NO_ANSWERS.includes(b)) return NEUTRAL_FIT
    if (a === b) return 1
    if (a === DONT_CARE || b === DONT_CARE) return WILDCARD_FIT
    return 0
}

/**
 * A user's first hobbies, deduped, capped so listing more hobbies cannot inflate a score.
 * @param user - User document.
 * @returns Unique hobbies.
 */
function cappedHobbies(user) {
    const hobbies = Array.isArray(user?.hobbies) ? user.hobbies.slice(0, HOBBY_CAP) : []
    return [...new Set(hobbies)]
}

/**
 * Hobby fit from the number of shared hobbies.
 * @param viewer - Viewing user.
 * @param candidate - Candidate user.
 * @returns Fit from 0 to 1.
 */
function hobbiesFit(viewer, candidate) {
    const mine = cappedHobbies(viewer)
    const theirs = cappedHobbies(candidate)
    if (mine.length === 0 || theirs.length === 0) return NEUTRAL_FIT
    const shared = theirs.filter((hobby) => mine.includes(hobby)).length
    return Math.min(shared, HOBBY_FULL_MATCH) / HOBBY_FULL_MATCH
}

/**
 * Lease fit: any shared lease type is perfect.
 * @param viewer - Viewing user.
 * @param candidate - Candidate user.
 * @returns Fit from 0 to 1.
 */
function leaseFit(viewer, candidate) {
    const mine = Array.isArray(viewer?.leaseType) ? viewer.leaseType : []
    const theirs = Array.isArray(candidate?.leaseType) ? candidate.leaseType : []
    if (mine.length === 0 || theirs.length === 0) return NEUTRAL_FIT
    return theirs.some((lease) => mine.includes(lease)) ? 1 : 0
}

/**
 * Compatibility of a candidate for the viewer, from 0 to 100. Mirrors
 * {@link buildCompatibilityExpression}; keep the two in step.
 * @param viewer - Viewing user.
 * @param candidate - Candidate user.
 * @returns The score.
 */
function computeCompatibility(viewer, candidate) {
    const fits = {
        budget: budgetFit(viewer, candidate),
        moveIn: moveInFit(viewer, candidate),
        location: locationFit(viewer, candidate),
        cleanliness: ordinalFit(CLEANLINESS_LEVELS, viewer?.cleanlinessPreferences, candidate?.cleanlinessPreferences),
        guests: ordinalFit(GUEST_LEVELS, viewer?.guestPreferences, candidate?.guestPreferences),
        hobbies: hobbiesFit(viewer, candidate),
        smoker: yesNoFit(viewer?.smokerPreferences, candidate?.smokerPreferences),
        pets: yesNoFit(viewer?.petPreferences, candidate?.petPreferences),
        lease: leaseFit(viewer, candidate),
    }
    return Object.entries(WEIGHTS).reduce((sum, [factor, weight]) => sum + weight * fits[factor], 0)
}

/**
 * Wraps an expression so it can read the candidate's budget as `$$bMin` / `$$bMax`, normalized
 * like {@link budgetRange} (`$$bMax` is null when there is no usable budget).
 * @param inner - Expression that uses `$$bMin` and `$$bMax`.
 * @returns A `$let` expression yielding `inner`.
 */
function withCandidateBudget(inner) {
    return {
        $let: {
            vars: { first: { $arrayElemAt: [{ $cond: [{ $isArray: '$budget' }, '$budget', []] }, 0] } },
            in: {
                $let: {
                    vars: {
                        bMax: {
                            $cond: [
                                { $and: [{ $isNumber: '$$first.max' }, { $gt: ['$$first.max', 0] }] },
                                '$$first.max',
                                null,
                            ],
                        },
                    },
                    in: {
                        $let: {
                            vars: {
                                bMin: {
                                    $cond: [
                                        {
                                            $and: [
                                                { $isNumber: '$$first.min' },
                                                { $gte: ['$$first.min', 0] },
                                                { $lte: ['$$first.min', '$$bMax'] },
                                            ],
                                        },
                                        '$$first.min',
                                        '$$bMax',
                                    ],
                                },
                            },
                            in: inner,
                        },
                    },
                },
            },
        },
    }
}

/**
 * Mongo twin of {@link budgetFit}.
 * @param viewer - Viewing user.
 * @returns Fit expression.
 */
function budgetFitExpression(viewer) {
    const a = budgetRange(viewer)
    if (!a) return NEUTRAL_FIT
    const midA = (a.min + a.max) / 2
    const midB = { $divide: [{ $add: ['$$bMin', '$$bMax'] }, 2] }
    return withCandidateBudget({
        $cond: [
            { $eq: ['$$bMax', null] },
            NEUTRAL_FIT,
            {
                $max: [
                    0,
                    {
                        $subtract: [
                            1,
                            {
                                $divide: [
                                    { $divide: [{ $abs: { $subtract: [midA, midB] } }, { $max: [midA, midB] }] },
                                    BUDGET_ZERO_FIT_GAP,
                                ],
                            },
                        ],
                    },
                ],
            },
        ],
    })
}

/**
 * Mongo twin of {@link moveInFit}.
 * @param viewer - Viewing user.
 * @returns Fit expression.
 */
function moveInFitExpression(viewer) {
    const preferred = viewer?.expectedMoveOut ? new Date(viewer.expectedMoveOut) : null
    if (!preferred || !Number.isFinite(preferred.getTime())) return NEUTRAL_FIT
    const flex = normalizeFlexibility(viewer.moveInFlexibilityMonths)
    const date = '$expectedMoveOut'
    return {
        $cond: [
            { $ne: [{ $type: date }, 'date'] },
            NEUTRAL_FIT,
            {
                $cond: [
                    {
                        $and: [
                            { $eq: [{ $year: date }, preferred.getUTCFullYear()] },
                            { $eq: [{ $month: date }, preferred.getUTCMonth() + 1] },
                            { $eq: [{ $dayOfMonth: date }, preferred.getUTCDate()] },
                        ],
                    },
                    1,
                    {
                        $max: [
                            0,
                            { $subtract: [1, { $divide: [monthDeltaExpression(date, preferred), flex + 1] }] },
                        ],
                    },
                ],
            },
        ],
    }
}

/**
 * Whole calendar months between a date field and a fixed date, as a Mongo expression.
 * @param field - Date field path (e.g. `$expectedMoveOut`).
 * @param fixed - The fixed date.
 * @returns Non-negative month delta expression.
 */
function monthDeltaExpression(field, fixed) {
    return {
        $abs: {
            $add: [
                { $multiply: [{ $subtract: [{ $year: field }, fixed.getUTCFullYear()] }, 12] },
                { $subtract: [{ $month: field }, fixed.getUTCMonth() + 1] },
            ],
        },
    }
}

/**
 * Mongo twin of {@link locationFit}; needs `distanceMeters` from `$geoNear`.
 * @param viewer - Viewing user.
 * @returns Fit expression.
 */
function locationFitExpression(viewer) {
    const byDistance = {
        $cond: [
            { $isNumber: '$distanceMeters' },
            { $max: [0, { $subtract: [1, { $divide: ['$distanceMeters', FEED_MAX_METERS] }] }] },
            NEUTRAL_FIT,
        ],
    }
    if (!viewer?.neighborhoodId) return byDistance
    return { $cond: [{ $eq: ['$neighborhoodId', viewer.neighborhoodId] }, 1, byDistance] }
}

/**
 * Mongo twin of {@link ordinalFit} for one of the candidate's fields.
 * @param levels - Answers from low to high.
 * @param field - Candidate field name.
 * @param viewerAnswer - Viewer's answer.
 * @returns Fit expression.
 */
function ordinalFitExpression(levels, field, viewerAnswer) {
    const i = levels.indexOf(viewerAnswer)
    if (i < 0) return NEUTRAL_FIT
    const j = { $indexOfArray: [levels, `$${field}`] }
    return {
        $cond: [
            { $lt: [j, 0] },
            NEUTRAL_FIT,
            { $subtract: [1, { $divide: [{ $abs: { $subtract: [i, j] } }, levels.length - 1] }] },
        ],
    }
}

/**
 * Mongo twin of {@link yesNoFit} for one of the candidate's fields.
 * @param field - Candidate field name.
 * @param viewerAnswer - Viewer's answer.
 * @returns Fit expression.
 */
function yesNoFitExpression(field, viewerAnswer) {
    if (!YES_NO_ANSWERS.includes(viewerAnswer)) return NEUTRAL_FIT
    const answer = `$${field}`
    return {
        $switch: {
            branches: [
                { case: { $not: [{ $in: [answer, YES_NO_ANSWERS] }] }, then: NEUTRAL_FIT },
                { case: { $eq: [answer, viewerAnswer] }, then: 1 },
                {
                    case: { $or: [{ $eq: [answer, DONT_CARE] }, { $eq: [viewerAnswer, DONT_CARE] }] },
                    then: WILDCARD_FIT,
                },
            ],
            default: 0,
        },
    }
}

/**
 * Mongo twin of {@link hobbiesFit}.
 * @param viewer - Viewing user.
 * @returns Fit expression.
 */
function hobbiesFitExpression(viewer) {
    const mine = cappedHobbies(viewer)
    if (mine.length === 0) return NEUTRAL_FIT
    const theirs = { $slice: [{ $cond: [{ $isArray: '$hobbies' }, '$hobbies', []] }, HOBBY_CAP] }
    return {
        $let: {
            vars: { theirs },
            in: {
                $cond: [
                    { $eq: [{ $size: '$$theirs' }, 0] },
                    NEUTRAL_FIT,
                    {
                        $divide: [
                            { $min: [{ $size: { $setIntersection: ['$$theirs', mine] } }, HOBBY_FULL_MATCH] },
                            HOBBY_FULL_MATCH,
                        ],
                    },
                ],
            },
        },
    }
}

/**
 * Mongo twin of {@link leaseFit}.
 * @param viewer - Viewing user.
 * @returns Fit expression.
 */
function leaseFitExpression(viewer) {
    const mine = Array.isArray(viewer?.leaseType) ? viewer.leaseType : []
    if (mine.length === 0) return NEUTRAL_FIT
    const theirs = { $cond: [{ $isArray: '$leaseType' }, '$leaseType', []] }
    return {
        $cond: [
            { $eq: [{ $size: theirs }, 0] },
            NEUTRAL_FIT,
            { $cond: [{ $gt: [{ $size: { $setIntersection: [theirs, mine] } }, 0] }, 1, 0] },
        ],
    }
}

/**
 * Mongo expression scoring each candidate document 0–100 for the viewer. Mirrors
 * {@link computeCompatibility}.
 * @param viewer - Viewing user.
 * @returns The score expression.
 */
function buildCompatibilityExpression(viewer) {
    const fits = {
        budget: budgetFitExpression(viewer),
        moveIn: moveInFitExpression(viewer),
        location: locationFitExpression(viewer),
        cleanliness: ordinalFitExpression(CLEANLINESS_LEVELS, 'cleanlinessPreferences', viewer?.cleanlinessPreferences),
        guests: ordinalFitExpression(GUEST_LEVELS, 'guestPreferences', viewer?.guestPreferences),
        hobbies: hobbiesFitExpression(viewer),
        smoker: yesNoFitExpression('smokerPreferences', viewer?.smokerPreferences),
        pets: yesNoFitExpression('petPreferences', viewer?.petPreferences),
        lease: leaseFitExpression(viewer),
    }
    return {
        $add: Object.entries(WEIGHTS).map(([factor, weight]) => ({ $multiply: [weight, fits[factor]] })),
    }
}

/**
 * Query clauses excluding Yes/No clashes on smoking and pets.
 * @param viewer - Viewing user.
 * @returns A Mongo filter (plain query, usable inside `$geoNear`).
 */
function dealbreakerFilter(viewer) {
    const filter = {}
    for (const field of ['smokerPreferences', 'petPreferences']) {
        if (viewer?.[field] === YES) filter[field] = { $ne: NO }
        if (viewer?.[field] === NO) filter[field] = { $ne: YES }
    }
    return filter
}

/**
 * `$expr` clauses for budgets that do not overlap and sit too far apart to work.
 * @param viewer - Viewing user.
 * @returns Expression that is true when the budgets are compatible.
 */
function budgetCompatibleExpression(viewer) {
    const a = budgetRange(viewer)
    if (!a) return true
    return withCandidateBudget({
        $or: [
            { $eq: ['$$bMax', null] },
            {
                $lte: [
                    { $subtract: [{ $max: [a.min, '$$bMin'] }, { $min: [a.max, '$$bMax'] }] },
                    { $multiply: [BUDGET_DEALBREAKER_GAP, { $max: [a.max, '$$bMax'] }] },
                ],
            },
        ],
    })
}

/**
 * JS twin of {@link budgetCompatibleExpression}.
 * @param viewer - Viewing user.
 * @param candidate - Candidate user.
 * @returns True unless the budgets are too far apart.
 */
function budgetsCompatible(viewer, candidate) {
    const a = budgetRange(viewer)
    const b = budgetRange(candidate)
    if (!a || !b) return true
    const gap = Math.max(a.min, b.min) - Math.min(a.max, b.max)
    return gap <= BUDGET_DEALBREAKER_GAP * Math.max(a.max, b.max)
}

/**
 * `$expr` clause: the candidate's own gender preference accepts the viewer (none set accepts all).
 * @param viewer - Viewing user.
 * @returns Expression.
 */
function candidateAcceptsGenderExpression(viewer) {
    if (!viewer?.gender) return true
    const accepted = [viewer.gender, SINGULAR_TO_PLURAL_GENDER[viewer.gender] || viewer.gender]
    const prefs = { $cond: [{ $isArray: '$genderPreferences' }, '$genderPreferences', []] }
    return {
        $or: [
            { $eq: [{ $size: prefs }, 0] },
            { $gt: [{ $size: { $setIntersection: [prefs, accepted] } }, 0] },
        ],
    }
}

/**
 * `$expr` clause: the candidate's own age range includes the viewer (no valid range accepts all).
 * @param viewerAge - Viewer's age in years, or null.
 * @returns Expression.
 */
function candidateAcceptsAgeExpression(viewerAge) {
    if (!Number.isFinite(viewerAge)) return true
    return {
        $let: {
            vars: {
                range: {
                    $arrayElemAt: [{ $cond: [{ $isArray: '$agePreferences' }, '$agePreferences', []] }, 0],
                },
            },
            in: {
                $or: [
                    { $not: [{ $isNumber: '$$range.min' }] },
                    { $not: [{ $isNumber: '$$range.max' }] },
                    { $gt: ['$$range.min', '$$range.max'] },
                    {
                        $and: [
                            { $lte: ['$$range.min', viewerAge] },
                            { $gte: ['$$range.max', viewerAge] },
                        ],
                    },
                ],
            },
        },
    }
}

/**
 * `$expr` clause: the viewer's move-in date sits inside the candidate's own flexibility
 * (0 months means the same day).
 * @param viewer - Viewing user.
 * @returns Expression.
 */
function candidateAcceptsMoveInExpression(viewer) {
    const preferred = viewer?.expectedMoveOut ? new Date(viewer.expectedMoveOut) : null
    if (!preferred || !Number.isFinite(preferred.getTime())) return true
    const flex = {
        $cond: [
            { $isNumber: '$moveInFlexibilityMonths' },
            { $min: [12, { $max: [0, { $round: ['$moveInFlexibilityMonths', 0] }] }] },
            0,
        ],
    }
    const date = '$expectedMoveOut'
    return {
        $or: [
            { $ne: [{ $type: date }, 'date'] },
            {
                $and: [
                    { $eq: [{ $year: date }, preferred.getUTCFullYear()] },
                    { $eq: [{ $month: date }, preferred.getUTCMonth() + 1] },
                    { $eq: [{ $dayOfMonth: date }, preferred.getUTCDate()] },
                ],
            },
            { $and: [{ $gt: [flex, 0] }, { $lte: [monthDeltaExpression(date, preferred), flex] }] },
        ],
    }
}

/**
 * Post-`$geoNear` match for the two-sided checks and the budget dealbreaker.
 * @param viewer - Viewing user.
 * @param viewerAge - Viewer's age in years, or null.
 * @returns A `$match` stage.
 */
function mutualMatchStage(viewer, viewerAge) {
    return {
        $match: {
            $expr: {
                $and: [
                    candidateAcceptsGenderExpression(viewer),
                    candidateAcceptsAgeExpression(viewerAge),
                    candidateAcceptsMoveInExpression(viewer),
                    budgetCompatibleExpression(viewer),
                ],
            },
        },
    }
}

module.exports = {
    NEUTRAL_FIT,
    WEIGHTS,
    budgetsCompatible,
    buildCompatibilityExpression,
    computeCompatibility,
    dealbreakerFilter,
    mutualMatchStage,
}
