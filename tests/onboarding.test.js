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
        expect(me.body.user.genderPreferences).toEqual(['Men'])
        expect(me.body.user.city).toEqual(['Los Angeles'])
        expect(me.body.user.agePreferences[0]).toMatchObject({ min: 21, max: 40 })
    })

    test('GET /auth/me returns neighborhood saved during survey', async () => {
        const user = await registerAndLogin(app)

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({ ...slimSurvey, neighborhoodId: 'santa-monica' })
            .expect(200)

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.neighborhoodId).toBe('santa-monica')
        expect(me.body.user.neighborhood).toBe('Santa Monica')
        expect(me.body.user.city).toEqual(['Los Angeles'])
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

    test('GET /auth/username/available reports taken vs free and allows own username', async () => {
        const first = await registerAndLogin(app, { email: 'one@test.com' })
        const second = await registerAndLogin(app, { email: 'two@test.com' })

        await request(app)
            .post('/auth/survey')
            .set(authHeader(first.accessToken))
            .send({ ...slimSurvey, username: 'takenname' })
            .expect(200)

        const taken = await request(app)
            .get('/auth/username/available')
            .query({ username: '@TakenName' })
            .set(authHeader(second.accessToken))
            .expect(200)

        expect(taken.body.available).toBe(false)
        expect(taken.body.username).toBe('takenname')

        const free = await request(app)
            .get('/auth/username/available')
            .query({ username: 'fresh_name' })
            .set(authHeader(second.accessToken))
            .expect(200)

        expect(free.body.available).toBe(true)

        const own = await request(app)
            .get('/auth/username/available')
            .query({ username: 'takenname' })
            .set(authHeader(first.accessToken))
            .expect(200)

        expect(own.body.available).toBe(true)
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
    test('completing onboarding with no bio writes a starter bio (KAN-164)', async () => {
        const user = await registerAndLogin(app)

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({ ...slimSurvey, neighborhoodId: 'santa-monica' })
            .expect(200)

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.bio).toContain('Santa Monica')
        expect(me.body.user.bioGenerated).toBe(true)

        const edited = await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ bio: 'My own words' })
            .expect(200)

        expect(edited.body.user.bio).toBe('My own words')
        expect(edited.body.user.bioGenerated).toBe(false)
    })

    test('completing onboarding keeps a bio the user already wrote (KAN-164)', async () => {
        const user = await registerAndLogin(app)

        await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ bio: 'Written by me' })
            .expect(200)

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send(slimSurvey)
            .expect(200)

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.bio).toBe('Written by me')
        expect(me.body.user.bioGenerated).toBe(false)
    })
})
