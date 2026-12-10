const request = require('supertest')
const { app } = require('../app')
const {
    authHeader,
    clearDb,
    registerAndLogin,
    slimSurvey,
    startTestDb,
    stopTestDb,
} = require('./helpers')

describe('KAN-11 slim onboarding', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('completing slim survey sets isOnboarded and stores username without @', async () => {
        const user = await registerAndLogin(app)

        const surveyRes = await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({
                ...slimSurvey,
                username: '@Cool_Roommate',
            })
            .expect(200)

        expect(surveyRes.body.isOnboarded).toBe(true)

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.username).toBe('cool_roommate')
        expect(me.body.user.isOnboarded).toBe(true)
        expect(me.body.user.phone).toBe(slimSurvey.phone)
    })

    test('username uniqueness is enforced', async () => {
        const first = await registerAndLogin(app, { email: 'one@test.com' })
        const second = await registerAndLogin(app, { email: 'two@test.com' })

        await request(app)
            .post('/auth/survey')
            .set(authHeader(first.accessToken))
            .send({ ...slimSurvey, username: 'takenname' })
            .expect(200)

        const conflict = await request(app)
            .post('/auth/survey')
            .set(authHeader(second.accessToken))
            .send({ ...slimSurvey, username: '@TakenName' })
            .expect(409)

        expect(conflict.body.error.message).toMatch(/already taken/i)
    })

    test('partial survey does not mark onboarded until required fields exist', async () => {
        const user = await registerAndLogin(app)

        const partial = await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({ gender: 'Woman', city: ['Los Angeles'] })
            .expect(200)

        expect(partial.body.isOnboarded).toBe(false)

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.isOnboarded).toBe(false)
    })
})
