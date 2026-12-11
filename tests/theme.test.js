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

describe('user theme', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('defaults to dark and saves only dark or light', async () => {
        const user = await registerAndLogin(app)

        const before = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)
        expect(before.body.user.theme).toBe('dark')

        await request(app)
            .post('/auth/theme')
            .set(authHeader(user.accessToken))
            .send({ theme: 'light' })
            .expect(200)

        const after = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)
        expect(after.body.user.theme).toBe('light')

        const stored = await User.findById(user.id).select('password theme')
        expect(stored.theme).toBe('light')
        expect(stored.password).toBeTruthy()

        await request(app)
            .post('/auth/theme')
            .set(authHeader(user.accessToken))
            .send({ theme: 'blue' })
            .expect(400)
    })
})