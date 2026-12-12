/**
 * @fileoverview Pull to refresh (KAN-195): `refresh: true` skips the Redis feed copy and
 * repopulates it, while a plain first-page request still serves the cached copy.
 */

const request = require('supertest')
const { authHeader, clearDb, registerAndLogin, startTestDb, stopTestDb } = require('./helpers')

const CACHED_PAYLOAD = { compatibleUsers: { 'cached@padpal.dev': { email: 'cached@padpal.dev' } }, images: {} }

jest.mock('../helpers/redis', () => ({
    ...jest.requireActual('../helpers/redis'),
    getCachedFeed: jest.fn(),
    setCachedFeed: jest.fn(),
}))

const redis = require('../helpers/redis')
const { app } = require('../app')

describe('feed refresh', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        redis.getCachedFeed.mockReset().mockResolvedValue(CACHED_PAYLOAD)
        redis.setCachedFeed.mockReset().mockResolvedValue(undefined)
    })

    test('serves the cached feed by default', async () => {
        const viewer = await registerAndLogin(app)
        const res = await request(app).post('/feed').set(authHeader(viewer.accessToken)).send({})

        expect(res.status).toBe(200)
        expect(res.body).toEqual(CACHED_PAYLOAD)
        expect(redis.setCachedFeed).not.toHaveBeenCalled()
    })

    test('refresh skips the cache and stores the fresh page', async () => {
        const viewer = await registerAndLogin(app)
        const res = await request(app)
            .post('/feed')
            .set(authHeader(viewer.accessToken))
            .send({ refresh: true })

        expect(res.status).toBe(200)
        expect(res.body.compatibleUsers).not.toHaveProperty('cached@padpal.dev')
        expect(redis.getCachedFeed).not.toHaveBeenCalled()
        expect(redis.setCachedFeed).toHaveBeenCalledWith(String(viewer.id), res.body)
    })

    test('rejects a non-boolean refresh flag', async () => {
        const viewer = await registerAndLogin(app)
        const res = await request(app)
            .post('/feed')
            .set(authHeader(viewer.accessToken))
            .send({ refresh: 'yes please' })

        expect(res.status).toBe(400)
    })
})
