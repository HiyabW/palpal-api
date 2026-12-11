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

async function onboard(appInstance, overrides = {}) {
    const user = await registerAndLogin(appInstance, overrides)
    const username = overrides.username || `user_${String(user.id).slice(-6)}`
    await request(appInstance)
        .post('/auth/survey')
        .set(authHeader(user.accessToken))
        .send({
            ...slimSurvey,
            username,
            phone: overrides.phone || slimSurvey.phone,
            roomsMode: overrides.roomsMode || 'fill',
            gender: overrides.gender || 'Woman',
            genderPreferences: overrides.genderPreferences || ['Women', 'Men'],
            city: overrides.city || ['Los Angeles'],
            agePreferences: overrides.agePreferences || [{ min: 18, max: 50 }],
            name: overrides.name || 'Pad Pal',
            cleanlinessPreferences: 'Important',
            petPreferences: 'Yes',
            hobbies: ['cooking'],
        })
        .expect(200)
    return { ...user, username }
}

describe('User match getMatch + saveMatch upsert (KAN-147)', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('getMatch is false after a one-way like (own swipe is not a mutual match)', async () => {
        const alice = await onboard(app, {
            email: 'alice-getmatch@test.com',
            username: 'alicegm',
            phone: '5551470001',
        })
        const bob = await onboard(app, {
            email: 'bob-getmatch@test.com',
            username: 'bobgm',
            phone: '5551470002',
        })

        await request(app)
            .post('/match/saveMatch')
            .set(authHeader(alice.accessToken))
            .send({ to: bob.id, isAMatch: true })
            .expect(200)

        const getMatch = await request(app)
            .post('/match/getMatch')
            .set(authHeader(alice.accessToken))
            .send({ to: bob.id })
            .expect(200)

        expect(getMatch.body.isAMatch).toBe(false)

        const chats = await request(app)
            .post('/chat/getChats')
            .set(authHeader(alice.accessToken))
            .send({ limit: 25 })
            .expect(200)

        expect(chats.body.messages || {}).toEqual({})
    })

    test('getMatch is true only after the reverse like exists', async () => {
        const alice = await onboard(app, {
            email: 'alice-mutual@test.com',
            username: 'alicemu',
            phone: '5551470003',
        })
        const bob = await onboard(app, {
            email: 'bob-mutual@test.com',
            username: 'bobmu',
            phone: '5551470004',
            name: 'Bob',
        })

        await request(app)
            .post('/match/saveMatch')
            .set(authHeader(bob.accessToken))
            .send({ to: alice.id, isAMatch: true })
            .expect(200)

        await request(app)
            .post('/match/saveMatch')
            .set(authHeader(alice.accessToken))
            .send({ to: bob.id, isAMatch: true })
            .expect(200)

        const getMatch = await request(app)
            .post('/match/getMatch')
            .set(authHeader(alice.accessToken))
            .send({ to: bob.id })
            .expect(200)

        expect(getMatch.body.isAMatch).toBe(true)

        const chats = await request(app)
            .post('/chat/getChats')
            .set(authHeader(alice.accessToken))
            .send({ limit: 25 })
            .expect(200)

        expect(chats.body.messages[bob.id]).toMatchObject({
            id: bob.id,
            name: 'Bob',
        })
        expect(chats.body.messages[bob.id].sortedMessages).toEqual([])
    })

    test('saveMatch upserts instead of 500 on a duplicate like', async () => {
        const alice = await onboard(app, {
            email: 'alice-upsert@test.com',
            username: 'aliceup',
            phone: '5551470005',
        })
        const bob = await onboard(app, {
            email: 'bob-upsert@test.com',
            username: 'bobup',
            phone: '5551470006',
        })

        await request(app)
            .post('/match/saveMatch')
            .set(authHeader(alice.accessToken))
            .send({ to: bob.id, isAMatch: true })
            .expect(200)

        const again = await request(app)
            .post('/match/saveMatch')
            .set(authHeader(alice.accessToken))
            .send({ to: bob.id, isAMatch: true })
            .expect(200)

        expect(again.body.savedMatch.isAMatch).toBe(true)
        expect(String(again.body.savedMatch.to)).toBe(String(bob.id))
    })
})
