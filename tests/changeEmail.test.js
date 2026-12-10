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

describe('KAN-63 change email', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('rejects taken emails and wrong passwords; confirm applies pending email', async () => {
        const user = await registerAndLogin(app, {
            email: 'old@test.com',
            password: 'secret1',
        })
        await registerAndLogin(app, {
            email: 'taken@test.com',
            password: 'secret2',
        })

        await request(app)
            .post('/auth/changeEmail')
            .set(authHeader(user.accessToken))
            .send({ email: 'taken@test.com', password: 'secret1' })
            .expect(409)

        await request(app)
            .post('/auth/changeEmail')
            .set(authHeader(user.accessToken))
            .send({ email: 'fresh@test.com', password: 'wrong' })
            .expect(401)

        const pending = await request(app)
            .post('/auth/changeEmail')
            .set(authHeader(user.accessToken))
            .send({ email: 'fresh@test.com', password: 'secret1' })
            .expect(200)

        expect(pending.body.pendingEmail).toBe('fresh@test.com')
        expect(pending.body.confirmToken).toBeTruthy()
        expect(pending.body.mock).toBe(true)

        const mePending = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)
        expect(mePending.body.user.email).toBe('old@test.com')
        expect(mePending.body.user.pendingEmail).toBe('fresh@test.com')

        await request(app)
            .post('/auth/confirmEmailChange')
            .send({ token: pending.body.confirmToken })
            .expect(200)

        const dbUser = await User.findById(user.id)
        expect(dbUser.email).toBe('fresh@test.com')
        expect(dbUser.pendingEmail).toBeFalsy()

        await request(app)
            .post('/auth/login')
            .send({ email: 'fresh@test.com', password: 'secret1' })
            .expect(200)
    })
})
