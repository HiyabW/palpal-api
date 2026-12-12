/**
 * @fileoverview Unit tests that seed users, once fitted, pass the owner's two-sided feed filters.
 */
const { feedFitUpdate, nearbyNeighborhoodIds } = require('../scripts/seed-feed-fit')
const { seedProfiles } = require('../scripts/seed-data')
const { budgetsCompatible } = require('../helpers/compatibility')
const { getAge } = require('../helpers/feedScoring')
const { candidateInMoveInWindow, calendarMonthDelta, isSameCalendarDay } = require('../helpers/moveIn')
const { FEED_MAX_MILES, haversineMiles, listNeighborhoods, locationFieldsFor, userPoint } = require('../helpers/neighborhoods')

const TODAY = new Date('2026-12-12T12:00:00Z')

/**
 * Owner account with strict preferences on every filter.
 * @param overrides - Fields to override.
 * @returns Owner user.
 */
function buildOwner(overrides = {}) {
  return {
    _id: 'owner',
    email: 'owner@example.com',
    gender: 'Woman',
    genderPreferences: [],
    age: new Date('1998-03-01T00:00:00Z'),
    agePreferences: [{ min: 25, max: 30 }],
    expectedMoveOut: new Date('2027-06-15T00:00:00Z'),
    moveInFlexibilityMonths: 0,
    budget: [{ min: 1500, max: 1800 }],
    smokerPreferences: 'No',
    petPreferences: 'Yes',
    verifiedOnly: true,
    ...locationFieldsFor('santa-monica'),
    ...overrides,
  }
}

/**
 * Whether the owner's feed would show a seed user, mirroring the feed pipeline's filters.
 * @param seed - Seed user after the fit update.
 * @param owner - Owner account.
 * @returns List of failed checks (empty when it passes).
 */
function failedChecks(seed, owner) {
  const failed = []
  const o = userPoint(owner)
  const p = userPoint(seed)
  if (!p || haversineMiles(o.lat, o.lng, p.lat, p.lng) > FEED_MAX_MILES) failed.push('distance')
  const age = getAge(TODAY, new Date(seed.age))
  if (age < owner.agePreferences[0].min || age > owner.agePreferences[0].max) failed.push('owner age')
  if (!candidateInMoveInWindow(owner, seed.expectedMoveOut, TODAY)) failed.push('owner move-in')
  if (owner.verifiedOnly && !seed.isVerified) failed.push('verified')
  if (seed.smokerPreferences === 'Yes') failed.push('smoker')
  if (seed.petPreferences === 'No') failed.push('pets')
  const prefs = seed.genderPreferences || []
  if (prefs.length && !prefs.includes('Women') && !prefs.includes('Woman')) failed.push('seed gender')
  const ownerAge = getAge(TODAY, owner.age)
  const range = seed.agePreferences?.[0]
  if (range && (ownerAge < range.min || ownerAge > range.max)) failed.push('seed age')
  const flex = Number(seed.moveInFlexibilityMonths) || 0
  const sameDay = isSameCalendarDay(seed.expectedMoveOut, owner.expectedMoveOut)
  if (!sameDay && !(flex > 0 && calendarMonthDelta(seed.expectedMoveOut, owner.expectedMoveOut) <= flex)) {
    failed.push('seed move-in')
  }
  if (!budgetsCompatible(owner, seed)) failed.push('budget')
  return failed
}

describe('feedFitUpdate', () => {
  const owner = buildOwner()
  const nearby = nearbyNeighborhoodIds(userPoint(owner), listNeighborhoods())

  test('every fitted seed user passes the owner feed filters both ways', () => {
    const failures = seedProfiles
      .map((seed) => ({ ...seed, ...feedFitUpdate(seed, owner, TODAY, nearby) }))
      .map((seed) => [seed.email, failedChecks(seed, owner)])
      .filter(([, failed]) => failed.length)
    expect(failures).toEqual([])
  })

  test('returns no changes for a seed user that already fits', () => {
    const fitted = { ...seedProfiles[0], ...feedFitUpdate(seedProfiles[0], owner, TODAY, nearby) }
    expect(feedFitUpdate(fitted, owner, TODAY, nearby)).toEqual({})
  })

  test('is deterministic across runs', () => {
    const seed = seedProfiles[5]
    expect(feedFitUpdate(seed, owner, TODAY, nearby)).toEqual(feedFitUpdate(seed, owner, TODAY, nearby))
  })

  test('leaves seed users alone when the owner has no preferences or location', () => {
    const loose = { _id: 'o', email: 'o@example.com' }
    const seed = { ...seedProfiles[0], genderPreferences: [], agePreferences: [], budget: [] }
    const update = feedFitUpdate(seed, loose, TODAY, [])
    expect(Object.keys(update)).not.toEqual(expect.arrayContaining(['location', 'agePreferences', 'budget']))
  })
})
