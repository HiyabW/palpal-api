/**
 * @fileoverview Feed ranking (KAN-190): JS/Mongo scorer parity, two-sided filters,
 * dealbreakers, partial credit, rank bonuses and the throttled activity stamp.
 */

const mongoose = require('mongoose')
const User = require('../models/userModels')
const { buildFeedPipeline } = require('../helpers/feedScoring')
const {
    NEUTRAL_FIT,
    WEIGHTS,
    buildCompatibilityExpression,
    computeCompatibility,
} = require('../helpers/compatibility')
const { markActive } = require('../helpers/activity')
const { locationFieldsFor } = require('../helpers/neighborhoods')
const { clearDb, startTestDb, stopTestDb } = require('./helpers')

const today = new Date(2026, 11, 10, 15, 0, 0)
const moveIn = new Date('2030-06-01T00:00:00.000Z')
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * A complete, fully compatible profile; tests override single fields.
 * @param overrides - Fields to replace.
 * @returns A plain user document.
 */
function profile(overrides = {}) {
    return {
        _id: new mongoose.Types.ObjectId(),
        email: `${new mongoose.Types.ObjectId()}@padpal.dev`,
        password: 'testpass',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: new Date(2000, 5, 15),
        agePreferences: [{ min: 18, max: 40 }],
        budget: [{ min: 1200, max: 1600 }],
        expectedMoveOut: moveIn,
        moveInFlexibilityMonths: 2,
        cleanlinessPreferences: 'Very Important',
        guestPreferences: 'Sometimes',
        smokerPreferences: 'No',
        petPreferences: "Don't care",
        hobbies: ['Cooking', 'Hiking', 'Film'],
        leaseType: ['Long-term'],
        ...locationFieldsFor('venice'),
        ...overrides,
    }
}

/**
 * Deterministic pseudo-random generator so the parity sweep is reproducible.
 * @param seed - Seed.
 * @returns A function returning floats in [0, 1).
 */
function seededRandom(seed) {
    let state = seed
    return () => {
        state = (state * 1664525 + 1013904223) % 4294967296
        return state / 4294967296
    }
}

/**
 * Inserts raw documents (no Mongoose casting) and builds indexes.
 * @param docs - User documents.
 * @returns Resolves once stored.
 */
async function insertUsers(docs) {
    await User.collection.insertMany(docs)
    await User.syncIndexes()
}

/**
 * Emails of the feed for a viewer, in rank order.
 * @param viewer - Viewing user.
 * @param options - Ranking options.
 * @returns Emails.
 */
async function feedEmails(viewer, options) {
    const rows = await User.aggregate(buildFeedPipeline(viewer, today, [], options))
    return rows.map((row) => row.email)
}

describe('compatibility in JS', () => {
    test('a perfect match scores 100 and the weights add up to 100', () => {
        expect(Object.values(WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100)
        const viewer = profile()
        expect(computeCompatibility(viewer, profile())).toBeCloseTo(100)
    })

    test('"Don\'t care" is a wildcard and only a Yes/No clash scores 0', () => {
        const viewer = profile({ smokerPreferences: 'No' })
        const clash = computeCompatibility(viewer, profile({ smokerPreferences: 'Yes' }))
        const wildcard = computeCompatibility(viewer, profile({ smokerPreferences: "Don't care" }))
        const same = computeCompatibility(viewer, profile({ smokerPreferences: 'No' }))
        expect(same - clash).toBeCloseTo(WEIGHTS.smoker)
        expect(same - wildcard).toBeCloseTo(WEIGHTS.smoker * 0.25)
    })

    test('scales give partial credit one step apart and none at opposite ends', () => {
        const viewer = profile({ cleanlinessPreferences: 'Very Important' })
        const base = computeCompatibility(viewer, profile())
        const oneStep = computeCompatibility(viewer, profile({ cleanlinessPreferences: 'Somewhat Important' }))
        const opposite = computeCompatibility(viewer, profile({ cleanlinessPreferences: 'Not Important' }))
        expect(base - oneStep).toBeCloseTo(WEIGHTS.cleanliness / 2)
        expect(base - opposite).toBeCloseTo(WEIGHTS.cleanliness)
    })

    test('hobbies are deduped and capped, so stuffing them does not help', () => {
        const viewer = profile({ hobbies: ['Cooking'] })
        const honest = computeCompatibility(viewer, profile({ hobbies: ['Cooking'] }))
        const stuffed = computeCompatibility(viewer, profile({ hobbies: ['Cooking', 'Cooking', 'Cooking', 'Cooking', 'Cooking'] }))
        expect(stuffed).toBeCloseTo(honest)
    })

    test('missing answers get neutral credit, so new profiles sit mid-pack', () => {
        const viewer = profile()
        const blank = computeCompatibility(viewer, {})
        const expected = Object.values(WEIGHTS).reduce((sum, weight) => sum + weight * NEUTRAL_FIT, 0)
        expect(blank).toBeCloseTo(expected)
    })

    test('closer budgets score higher', () => {
        const viewer = profile({ budget: [{ min: 1200, max: 1600 }] })
        const close = computeCompatibility(viewer, profile({ budget: [{ min: 1300, max: 1700 }] }))
        const far = computeCompatibility(viewer, profile({ budget: [{ min: 1700, max: 2100 }] }))
        expect(close).toBeGreaterThan(far)
    })
})

describe('feed ranking in Mongo', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('the pipeline score matches computeCompatibility for varied and messy profiles', async () => {
        const random = seededRandom(42)
        const pick = (options) => options[Math.floor(random() * options.length)]
        const neighborhoods = ['venice', 'santa-monica', 'mar-vista', 'culver-city', 'playa-vista']
        const candidates = Array.from({ length: 120 }, () => {
            const max = pick([900, 1400, 1800, 2500, 4000, 0, '1500', undefined])
            return profile({
                budget: pick([
                    [{ min: pick([500, 1000, 1500, undefined, -5, 9999]), max }],
                    [],
                    undefined,
                ]),
                expectedMoveOut: pick([
                    moveIn,
                    new Date(moveIn.getTime() + 20 * DAY_MS),
                    new Date(moveIn.getTime() + 75 * DAY_MS),
                    new Date(moveIn.getTime() - 200 * DAY_MS),
                    undefined,
                ]),
                cleanlinessPreferences: pick(['Very Important', 'Somewhat Important', 'Not Important', 'Huh', undefined]),
                guestPreferences: pick(['Very Often', 'Sometimes', 'Never', undefined]),
                smokerPreferences: pick(['Yes', 'No', "Don't care", undefined]),
                petPreferences: pick(['Yes', 'No', "Don't care", undefined]),
                hobbies: pick([
                    ['Cooking', 'Hiking'],
                    ['Film', 'Film', 'Film', 'Film', 'Cooking'],
                    ['Gaming', 'Cooking', 'Hiking', 'Film', 'Yoga'],
                    [],
                    undefined,
                ]),
                leaseType: pick([['Long-term'], ['Sublease'], [], undefined]),
                ...locationFieldsFor(pick(neighborhoods)),
            })
        })
        await insertUsers(candidates)

        const viewers = [
            profile(),
            profile({ budget: undefined, hobbies: [], leaseType: undefined, cleanlinessPreferences: undefined }),
            profile({ smokerPreferences: "Don't care", moveInFlexibilityMonths: 0, budget: [{ min: 2000, max: 1000 }] }),
            profile({ expectedMoveOut: undefined, neighborhoodId: undefined, ...locationFieldsFor('culver-city') }),
        ]

        for (const viewer of viewers) {
            const rows = await User.aggregate([
                {
                    $geoNear: {
                        near: { type: 'Point', coordinates: viewer.location.coordinates },
                        distanceField: 'distanceMeters',
                        spherical: true,
                    },
                },
                { $project: { compatibility: buildCompatibilityExpression(viewer) } },
            ])
            expect(rows).toHaveLength(candidates.length)
            const byId = new Map(candidates.map((candidate) => [String(candidate._id), candidate]))
            for (const row of rows) {
                const expected = computeCompatibility(viewer, byId.get(String(row._id)))
                expect(Math.abs(row.compatibility - expected)).toBeLessThan(0.05)
            }
        }
    })

    test('the candidate must accept the viewer back on gender, age and move-in', async () => {
        await insertUsers([
            profile({ email: 'ok@padpal.dev' }),
            profile({ email: 'wants-men@padpal.dev', genderPreferences: ['Men'] }),
            profile({ email: 'wants-older@padpal.dev', agePreferences: [{ min: 35, max: 45 }] }),
            profile({
                email: 'strict-date@padpal.dev',
                expectedMoveOut: new Date(moveIn.getTime() + 35 * DAY_MS),
                moveInFlexibilityMonths: 0,
            }),
            profile({ email: 'no-prefs@padpal.dev', genderPreferences: [], agePreferences: [] }),
        ])

        const emails = await feedEmails(profile())
        expect(emails.sort()).toEqual(['no-prefs@padpal.dev', 'ok@padpal.dev'])
    })

    test('smoking and pet clashes and far-apart budgets are dealbreakers', async () => {
        await insertUsers([
            profile({ email: 'ok@padpal.dev' }),
            profile({ email: 'smoker@padpal.dev', smokerPreferences: 'Yes' }),
            profile({ email: 'whatever@padpal.dev', smokerPreferences: "Don't care" }),
            profile({ email: 'pets@padpal.dev', petPreferences: 'Yes' }),
            profile({ email: 'rich@padpal.dev', budget: [{ min: 3000, max: 4000 }] }),
            profile({ email: 'stretch@padpal.dev', budget: [{ min: 1750, max: 2200 }] }),
        ])

        const viewer = profile({ smokerPreferences: 'No', petPreferences: 'No' })
        const emails = await feedEmails(viewer)
        expect(emails.sort()).toEqual(['ok@padpal.dev', 'stretch@padpal.dev', 'whatever@padpal.dev'])
    })

    test('ranks by compatibility, boosts people who liked you, and breaks ties by activity', async () => {
        const likedMe = profile({ email: 'liked-me@padpal.dev', guestPreferences: 'Never' })
        await insertUsers([
            profile({ email: 'best@padpal.dev', lastActiveAt: new Date(today.getTime() - 30 * DAY_MS) }),
            profile({ email: 'twin-active@padpal.dev', guestPreferences: 'Very Often', lastActiveAt: new Date(today.getTime() - 20 * DAY_MS) }),
            profile({ email: 'twin-dormant@padpal.dev', guestPreferences: 'Very Often', lastActiveAt: new Date(today.getTime() - 40 * DAY_MS) }),
            likedMe,
        ])

        const viewer = profile()
        expect(await feedEmails(viewer)).toEqual([
            'best@padpal.dev',
            'twin-active@padpal.dev',
            'twin-dormant@padpal.dev',
            'liked-me@padpal.dev',
        ])
        expect((await feedEmails(viewer, { likedMeIds: [likedMe._id] }))[0]).toBe('liked-me@padpal.dev')
    })

    test('a viewer with no gender preference sees every gender', async () => {
        await insertUsers([
            profile({ email: 'woman@padpal.dev' }),
            profile({ email: 'man@padpal.dev', gender: 'Man' }),
        ])
        const emails = await feedEmails(profile({ genderPreferences: [] }))
        expect(emails.sort()).toEqual(['man@padpal.dev', 'woman@padpal.dev'])
    })

    test('markActive writes at most once per 15 minutes', async () => {
        const user = profile({ lastActiveAt: undefined })
        await insertUsers([user])
        const first = new Date(today.getTime())
        await markActive(user._id, first)
        await markActive(user._id, new Date(first.getTime() + 5 * 60 * 1000))
        expect((await User.findById(user._id).lean()).lastActiveAt).toEqual(first)

        const later = new Date(first.getTime() + 16 * 60 * 1000)
        await markActive(user._id, later)
        expect((await User.findById(user._id).lean()).lastActiveAt).toEqual(later)
    })
})
