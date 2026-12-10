const request = require('supertest')
const { app } = require('../app')
const {
    authHeader,
    clearDb,
    registerAndLogin,
    startTestDb,
    stopTestDb,
} = require('./helpers')
const { MOCK_CODE, clearMockCodes } = require('../helpers/phoneVerify')
const User = require('../models/userModels')

describe('KAN-59 phone SMS verification', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        clearMockCodes()
    })

    test('send-code then verify-code marks phoneVerifiedAt', async () => {
        const user = await registerAndLogin(app, { phone: '6619772543' })

        const send = await request(app)
            .post('/auth/phone/send-code')
            .set(authHeader(user.accessToken))
            .send({ phone: '6619772543' })
            .expect(200)

        expect(send.body.ok).toBe(true)
        expect(send.body.mock).toBe(true)

        const verify = await request(app)
            .post('/auth/phone/verify-code')
            .set(authHeader(user.accessToken))
            .send({ phone: '6619772543', code: MOCK_CODE })
            .expect(200)

        expect(verify.body.ok).toBe(true)
        expect(verify.body.phone).toBe('6619772543')
        expect(verify.body.phoneVerifiedAt).toBeTruthy()

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.phone).toBe('6619772543')
        expect(me.body.user.phoneVerifiedAt).toBeTruthy()
    })

    test('wrong code is rejected', async () => {
        const user = await registerAndLogin(app)

        await request(app)
            .post('/auth/phone/send-code')
            .set(authHeader(user.accessToken))
            .send({ phone: '5551234567' })
            .expect(200)

        const bad = await request(app)
            .post('/auth/phone/verify-code')
            .set(authHeader(user.accessToken))
            .send({ phone: '5551234567', code: '999999' })
            .expect(400)

        expect(bad.body.error.message).toMatch(/invalid/i)

        const dbUser = await User.findById(user.id)
        expect(dbUser.phoneVerifiedAt).toBeFalsy()
    })

    test('changing phone via survey clears verification', async () => {
        const user = await registerAndLogin(app, { phone: '5551234567' })

        await request(app)
            .post('/auth/phone/send-code')
            .set(authHeader(user.accessToken))
            .send({ phone: '5551234567' })
            .expect(200)

        await request(app)
            .post('/auth/phone/verify-code')
            .set(authHeader(user.accessToken))
            .send({ phone: '5551234567', code: MOCK_CODE })
            .expect(200)

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({ phone: '6619772543' })
            .expect(200)

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.phone).toBe('6619772543')
        expect(me.body.user.phoneVerifiedAt).toBeNull()
    })
})
