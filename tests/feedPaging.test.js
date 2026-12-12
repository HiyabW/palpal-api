/**
 * @fileoverview Feed paging and scale (KAN-191): one page per request with `hasMore`, `exclude`
 * for cards already in the stack, swiped people dropped without per-candidate lookups, and a
 * working `$geoNear` when the legacy geo index still exists.
 */

const request = require('supertest')
const mongoose = require('mongoose')
const { app } = require('../app')
const User = require('../models/userModels')
const Match = require('../models/matchModels')
const { FEED_PAGE_SIZE } = require('../helpers/feedScoring')
const { locationFieldsFor } = require('../helpers/neighborhoods')
const { authHeader, clearDb, registerAndLogin, startTestDb, stopTestDb } = require('./helpers')

const moveIn = new Date('2030-06-01T00:00:00.000Z')
const CANDIDATE_COUNT = FEED_PAGE_SIZE + 5

/**
 * A complete profile near Venice.
 * @param overrides - Fields to replace.
 * @returns A plain user document.
 */
function profile(overrides = {}) {
    return {
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: new Date(2000, 5, 15),
        agePreferences: [{ min: 18, max: 40 }],
        budget: [{ min: 1200, max: 1600 }],
        expectedMoveOut: moveIn,
        moveInFlexibilityMonths: 2,
        ...locationFieldsFor('venice'),
        ...overrides,
    }
}

/**
 * Registers a viewer with a complete profile and seeds candidates around them.
 * @returns The viewer's auth and the candidates' ids.
 */
async function seedFeed() {
    const viewer = await registerAndLogin(app)
    await User.updateOne({ _id: viewer.id }, { $set: profile() })
    const candidates = Array.from({ length: CANDIDATE_COUNT }, (_, i) => ({
        _id: new mongoose.Types.ObjectId(),
        email: `candidate${i}@padpal.dev`,
        password: 'x',
        ...profile({ hobbies: i % 2 ? ['Cooking'] : [] }),
    }))
    await User.collection.insertMany(candidates)
    await User.syncIndexes()
    return { viewer, candidateIds: candidates.map((candidate) => String(candidate._id)) }
}

/**
 * Calls the feed.
 * @param viewer - Viewer auth.
 * @param body - Request body.
 * @returns The response.
 */
function getFeed(viewer, body = {}) {
    return request(app).post('/feed').set(authHeader(viewer.accessToken)).send(body)
}

/**
 * Ids in a feed response, in rank order.
 * @param res - Feed response.
 * @returns Candidate ids.
 */
function feedIds(res) {
    return Object.values(res.body.compatibleUsers).map((user) => String(user._id))
}

describe('feed paging', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('returns one page with hasMore, then the rest when the stack is excluded', async () => {
        const { viewer, candidateIds } = await seedFeed()

        const first = await getFeed(viewer).expect(200)
        expect(feedIds(first)).toHaveLength(FEED_PAGE_SIZE)
        expect(first.body.hasMore).toBe(true)
        expect(Object.keys(first.body.images)).toHaveLength(FEED_PAGE_SIZE)

        const second = await getFeed(viewer, { exclude: feedIds(first) }).expect(200)
        expect(second.body.hasMore).toBe(false)
        expect(feedIds(second)).toHaveLength(CANDIDATE_COUNT - FEED_PAGE_SIZE)
        expect([...feedIds(first), ...feedIds(second)].sort()).toEqual([...candidateIds].sort())
    })

    test('people the viewer already swiped on never come back', async () => {
        const { viewer, candidateIds } = await seedFeed()
        const swiped = candidateIds.slice(0, 3)
        await Match.insertMany(
            swiped.map((to) => ({ from: viewer.id, to, type: 'user', isAMatch: false }))
        )

        const first = await getFeed(viewer).expect(200)
        const second = await getFeed(viewer, { exclude: feedIds(first) }).expect(200)
        const seen = [...feedIds(first), ...feedIds(second)]
        expect(seen).toHaveLength(CANDIDATE_COUNT - swiped.length)
        expect(seen.filter((id) => swiped.includes(id))).toEqual([])
    })

    test('rejects a malformed or oversized exclude list', async () => {
        const { viewer } = await seedFeed()
        await getFeed(viewer, { exclude: ['nope'] }).expect(400)
        const tooMany = Array.from({ length: 101 }, () => String(new mongoose.Types.ObjectId()))
        await getFeed(viewer, { exclude: tooMany }).expect(400)
    })

    test('still works when the legacy single-field geo index exists too', async () => {
        const { viewer } = await seedFeed()
        await User.collection.createIndex({ location: '2dsphere' })

        const res = await getFeed(viewer).expect(200)
        expect(feedIds(res)).toHaveLength(FEED_PAGE_SIZE)
    })
})
