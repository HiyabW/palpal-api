const request = require('supertest')
const { app } = require('../app')
const User = require('../models/userModels')
const {
    authHeader,
    clearDb,
    registerAndLogin,
    startTestDb,
    stopTestDb,
} = require('./helpers')

describe('KAN-144 identity-verified social handles', () => {
    beforeAll(async () => {
        process.env.ACCESS_TOKEN_SECRET = process.env.ACCESS_TOKEN_SECRET || 'test-access'
        process.env.REFRESH_TOKEN_SECRET = process.env.REFRESH_TOKEN_SECRET || 'test-refresh'
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    async function verifiedUser(overrides = {}) {
        const user = await registerAndLogin(app, overrides)
        await User.updateOne({ _id: user.id }, { $set: { isVerified: true } })
        return user
    }

    test('rejects handle availability when identity is not verified', async () => {
        const user = await registerAndLogin(app)
        const res = await request(app)
            .get('/auth/social/instagram/handle/available')
            .query({ handle: 'padpal.ig' })
            .set(authHeader(user.accessToken))
            .expect(403)
        expect(res.body.error.message).toMatch(/identity/i)
    })

    test('availability returns true for a free handle when verified', async () => {
        const user = await verifiedUser()
        const res = await request(app)
            .get('/auth/social/twitter/handle/available')
            .query({ handle: 'padpal_x' })
            .set(authHeader(user.accessToken))
            .expect(200)
        expect(res.body).toEqual({
            available: true,
            handle: 'padpal_x',
            provider: 'twitter',
        })
    })

    test('saving a handle links the profile URL for a verified user', async () => {
        const user = await verifiedUser()
        const res = await request(app)
            .put('/auth/social/instagram/handle')
            .set(authHeader(user.accessToken))
            .send({ handle: '@PadPal.Ig' })
            .expect(200)

        expect(res.body.user.instagram).toBe('https://instagram.com/padpal.ig')
        expect(res.body.user.socialConnections.instagram.handle).toBe('padpal.ig')
        expect(res.body.user.socialConnections.instagram.method).toBe('handle')
        expect(res.body.user.socialConnections.instagram.profileUrl).toBe(
            'https://instagram.com/padpal.ig'
        )

        const saved = await User.findById(user.id)
        expect(saved.socialConnections.instagram.providerUserId).toBe(
            'handle:instagram:padpal.ig'
        )
    })

    test('refuses a handle already claimed by another user', async () => {
        const first = await verifiedUser()
        const second = await verifiedUser({ email: 'second@test.com' })
        await request(app)
            .put('/auth/social/twitter/handle')
            .set(authHeader(first.accessToken))
            .send({ handle: 'taken_x' })
            .expect(200)

        const available = await request(app)
            .get('/auth/social/twitter/handle/available')
            .query({ handle: 'taken_x' })
            .set(authHeader(second.accessToken))
            .expect(200)
        expect(available.body.available).toBe(false)

        const res = await request(app)
            .put('/auth/social/twitter/handle')
            .set(authHeader(second.accessToken))
            .send({ handle: 'taken_x' })
            .expect(409)
        expect(res.body.error.message).toMatch(/already linked/i)
    })

    test('rejects invalid twitter handles', async () => {
        const user = await verifiedUser()
        const res = await request(app)
            .put('/auth/social/twitter/handle')
            .set(authHeader(user.accessToken))
            .send({ handle: 'too-long-and-invalid!!' })
            .expect(400)
        expect(res.body.error.message).toMatch(/x handle/i)
    })

    test('saving a TikTok handle builds the profile URL', async () => {
        const user = await verifiedUser()
        const res = await request(app)
            .put('/auth/social/tiktok/handle')
            .set(authHeader(user.accessToken))
            .send({ handle: '@padpal.tt' })
            .expect(200)

        expect(res.body.user.tiktok).toBe('https://www.tiktok.com/@padpal.tt')
        expect(res.body.user.socialConnections.tiktok.handle).toBe('padpal.tt')
        expect(res.body.user.socialConnections.tiktok.method).toBe('handle')
    })
})
