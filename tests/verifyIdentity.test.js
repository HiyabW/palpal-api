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

describe('KAN-62 identity verification', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('/me exposes incomplete verification; verifyIdentity flips status only on success', async () => {
        const user = await registerAndLogin(app)

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.isVerified).toBe(false)
        expect(me.body.user.verificationStatus).toBe('incomplete')
        expect(me.body.user.identityVerifiedAt).toBeNull()

        await request(app)
            .post('/auth/verifyIdentity')
            .set(authHeader(user.accessToken))
            .send({ success: false })
            .expect(400)

        const verified = await request(app)
            .post('/auth/verifyIdentity')
            .set(authHeader(user.accessToken))
            .send({ success: true, source: 'settings' })
            .expect(200)

        expect(verified.body.isVerified).toBe(true)
        expect(verified.body.verificationStatus).toBe('complete')
        expect(verified.body.identityVerifiedAt).toBeTruthy()

        const dbUser = await User.findById(user.id)
        expect(dbUser.isVerified).toBe(true)
        expect(dbUser.identityVerifiedAt).toBeTruthy()

        const meDone = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)
        expect(meDone.body.user.isVerified).toBe(true)
        expect(meDone.body.user.verificationStatus).toBe('complete')

        const getUser = await request(app)
            .post('/feed/getUser')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(200)
        expect(getUser.body.user.isVerified).toBe(true)
    })

    test('survey cannot mass-assign isVerified', async () => {
        const user = await registerAndLogin(app)

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({ bio: 'hi', isVerified: true })
            .expect(400)

        const dbUser = await User.findById(user.id)
        expect(dbUser.isVerified).toBe(false)
    })
})
