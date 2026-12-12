/**
 * @fileoverview Adjusts seed users so they pass the owner account's two-sided feed filters
 * (KAN-190): nearby location, the owner's own filters, and preferences that accept the owner back.
 * Only fields that would exclude a seed user are changed, so the rest of each persona stays varied.
 */

const User = require('../models/userModels')
const { FEED_MAX_MILES, haversineMiles, locationFieldsFor, userPoint } = require('../helpers/neighborhoods')
const { getAge, mapGenderPreferences } = require('../helpers/feedScoring')
const { budgetsCompatible } = require('../helpers/compatibility')
const { calendarMonthDelta, isSameCalendarDay, moveInMatchFilter } = require('../helpers/moveIn')

const YES = 'Yes'
const NO = 'No'
const DONT_CARE = "Don't care"
const DAY_MS = 24 * 60 * 60 * 1000

const PLURAL_GENDER = {
    Woman: 'Women',
    Man: 'Men',
    'Non binary': 'Non binary',
}

/**
 * Stable 32-bit hash of a string.
 * @param value - Text to hash.
 * @returns Unsigned hash.
 */
function hashString(value) {
    let hash = 0
    for (let i = 0; i < value.length; i += 1) {
        hash = (hash * 31 + value.charCodeAt(i)) >>> 0
    }
    return hash
}

/**
 * First age range in a user's `agePreferences`, when it is valid.
 * @param user - User.
 * @returns `{ min, max }` or null.
 */
function ageRange(user) {
    const range = Array.isArray(user?.agePreferences) ? user.agePreferences[0] : null
    const min = Number(range?.min)
    const max = Number(range?.max)
    return Number.isFinite(min) && Number.isFinite(max) && min <= max ? { min, max } : null
}

/**
 * Birthday that makes someone a given age today, half a year past that birthday so the age holds for months.
 * @param today - Reference date.
 * @param years - Age in years.
 * @returns Birthday date.
 */
function birthdayForAge(today, years) {
    return new Date(Date.UTC(today.getUTCFullYear() - years, today.getUTCMonth() - 6, today.getUTCDate()))
}

/**
 * Neighborhood ids within the feed radius of a point.
 * @param point - `{ lat, lng }`.
 * @param neighborhoods - Neighborhood options.
 * @returns Nearby neighborhood ids.
 */
function nearbyNeighborhoodIds(point, neighborhoods) {
    return neighborhoods
        .filter((n) => haversineMiles(point.lat, point.lng, n.lat, n.lng) <= FEED_MAX_MILES)
        .map((n) => n.id)
}

/**
 * Changes a seed user needs to show up in the viewer's feed.
 * @param seed - Seed user (plain object or document).
 * @param viewer - Owner account.
 * @param today - Reference date.
 * @param nearbyIds - Neighborhood ids inside the viewer's feed radius.
 * @returns Fields to `$set` on the seed user; empty when it already fits.
 */
function feedFitUpdate(seed, viewer, today, nearbyIds = []) {
    const update = {}
    const key = String(seed.email || seed._id)

    const viewerPoint = userPoint(viewer)
    const seedPoint = userPoint(seed)
    const outOfRange =
        !seedPoint ||
        (viewerPoint &&
            haversineMiles(viewerPoint.lat, viewerPoint.lng, seedPoint.lat, seedPoint.lng) > FEED_MAX_MILES)
    if (viewerPoint && outOfRange && nearbyIds.length) {
        Object.assign(update, locationFieldsFor(nearbyIds[hashString(`near:${key}`) % nearbyIds.length]))
    }

    const viewerAges = ageRange(viewer)
    let seedBirthday = seed.age ? new Date(seed.age) : null
    const seedAge = seedBirthday ? getAge(today, seedBirthday) : null
    if (viewerAges && !(seedAge >= viewerAges.min && seedAge <= viewerAges.max)) {
        const years = viewerAges.min + (hashString(`age:${key}`) % (viewerAges.max - viewerAges.min + 1))
        seedBirthday = birthdayForAge(today, years)
        update.age = seedBirthday
    }

    const window = moveInMatchFilter(viewer, today).expectedMoveOut
    let seedMoveIn = seed.expectedMoveOut ? new Date(seed.expectedMoveOut) : null
    const lower = window.$gte || new Date(window.$gt.getTime() + DAY_MS)
    const upper = window.$lte || new Date(lower.getTime() + 180 * DAY_MS)
    if (!seedMoveIn || seedMoveIn < lower || seedMoveIn > upper) {
        const spanDays = Math.max(0, Math.floor((upper - lower) / DAY_MS))
        seedMoveIn = new Date(lower.getTime() + (hashString(`movein:${key}`) % (spanDays + 1)) * DAY_MS)
        seedMoveIn = new Date(Date.UTC(seedMoveIn.getUTCFullYear(), seedMoveIn.getUTCMonth(), seedMoveIn.getUTCDate()))
        update.expectedMoveOut = seedMoveIn
    }

    if (viewer.verifiedOnly === true && seed.isVerified !== true) update.isVerified = true

    for (const field of ['smokerPreferences', 'petPreferences']) {
        if ((viewer[field] === YES && seed[field] === NO) || (viewer[field] === NO && seed[field] === YES)) {
            update[field] = DONT_CARE
        }
    }

    const viewerGender = PLURAL_GENDER[viewer.gender] || viewer.gender
    const seedGenders = Array.isArray(seed.genderPreferences) ? seed.genderPreferences : []
    if (viewerGender && seedGenders.length && !seedGenders.includes(viewerGender) && !seedGenders.includes(viewer.gender)) {
        update.genderPreferences = [...seedGenders, viewerGender]
    }

    const viewerAge = viewer.age ? getAge(today, new Date(viewer.age)) : null
    const seedAges = ageRange(seed)
    if (Number.isFinite(viewerAge) && seedAges && (viewerAge < seedAges.min || viewerAge > seedAges.max)) {
        update.agePreferences = [{ min: Math.min(seedAges.min, viewerAge), max: Math.max(seedAges.max, viewerAge) }]
    }

    const viewerMoveIn = viewer.expectedMoveOut ? new Date(viewer.expectedMoveOut) : null
    if (viewerMoveIn && Number.isFinite(viewerMoveIn.getTime()) && !isSameCalendarDay(seedMoveIn, viewerMoveIn)) {
        const needed = Math.max(1, calendarMonthDelta(seedMoveIn, viewerMoveIn))
        if (!(Number(seed.moveInFlexibilityMonths) >= needed)) update.moveInFlexibilityMonths = Math.min(12, needed)
    }

    if (!budgetsCompatible(viewer, seed) && Array.isArray(viewer.budget) && viewer.budget[0]) {
        update.budget = [{ min: viewer.budget[0].min, max: viewer.budget[0].max }]
    }

    return update
}

/**
 * Whether the viewer's own gender filter lets a seed user through (seed gender is not changed).
 * @param seed - Seed user.
 * @param viewer - Owner account.
 * @returns True when the viewer accepts the seed user's gender.
 */
function viewerAcceptsGender(seed, viewer) {
    const genders = mapGenderPreferences(viewer.genderPreferences || [])
    return genders.length === 0 || genders.includes(seed.gender)
}

/**
 * Applies {@link feedFitUpdate} to every seed user in the database.
 * @param viewer - Owner account document.
 * @param seededUsers - Seed user documents.
 * @param neighborhoods - Neighborhood options.
 * @param today - Reference date.
 * @returns Counts of adjusted seed users and of ones the viewer's gender filter still hides.
 */
async function fitSeedUsersToViewer(viewer, seededUsers, neighborhoods, today = new Date()) {
    const point = userPoint(viewer)
    const nearbyIds = point ? nearbyNeighborhoodIds(point, neighborhoods) : []
    const ops = []
    for (const seed of seededUsers) {
        const update = feedFitUpdate(seed, viewer, today, nearbyIds)
        if (Object.keys(update).length) ops.push({ updateOne: { filter: { _id: seed._id }, update: { $set: update } } })
    }
    if (ops.length) await User.bulkWrite(ops)
    return {
        adjusted: ops.length,
        hiddenByGender: seededUsers.filter((seed) => !viewerAcceptsGender(seed, viewer)).length,
    }
}

module.exports = {
    feedFitUpdate,
    fitSeedUsersToViewer,
    nearbyNeighborhoodIds,
}
