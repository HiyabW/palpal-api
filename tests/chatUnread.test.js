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

async function mutualMatch(a, b) {
    await request(app)
        .post('/match/saveMatch')
        .set(authHeader(a.accessToken))
        .send({ to: b.id, isAMatch: true })
        .expect(200)

    await request(app)
        .post('/match/saveMatch')
        .set(authHeader(b.accessToken))
        .send({ to: a.id, isAMatch: true })
        .expect(200)
}

describe('Chat unread + markRead (KAN-102)', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('getChats reports hasUnread/unreadCount for inbound messages; markRead clears them', async () => {
        const alice = await onboard(app, {
            email: 'alice-unread@test.com',
            username: 'aliceu',
            phone: '5551110001',
        })
        const bob = await onboard(app, {
            email: 'bob-unread@test.com',
            username: 'bobu',
            phone: '5551110002',
        })

        await mutualMatch(alice, bob)

        await request(app)
            .post('/chat/sendMessage')
            .set(authHeader(alice.accessToken))
            .send({ to: bob.id, message: 'hey bob', date: new Date().toISOString() })
            .expect(200)

        await request(app)
            .post('/chat/sendMessage')
            .set(authHeader(alice.accessToken))
            .send({ to: bob.id, message: 'you there?', date: new Date().toISOString() })
            .expect(200)

        const bobChats = await request(app)
            .post('/chat/getChats')
            .set(authHeader(bob.accessToken))
            .expect(200)

        const bobThread =
            bobChats.body.messages[alice.id] ||
            bobChats.body.messages[String(alice.id)]
        expect(bobThread).toBeTruthy()
        expect(bobThread.hasUnread).toBe(true)
        expect(bobThread.unreadCount).toBe(2)

        const aliceChats = await request(app)
            .post('/chat/getChats')
            .set(authHeader(alice.accessToken))
            .expect(200)
        const aliceThread =
            aliceChats.body.messages[bob.id] ||
            aliceChats.body.messages[String(bob.id)]
        expect(aliceThread.hasUnread).toBe(false)
        expect(aliceThread.unreadCount).toBe(0)

        const marked = await request(app)
            .post('/chat/markRead')
            .set(authHeader(bob.accessToken))
            .send({ partnerId: String(alice.id) })
            .expect(200)

        expect(marked.body.hasUnread).toBe(false)
        expect(marked.body.unreadCount).toBe(0)
        expect(marked.body.partnerId).toBe(String(alice.id))

        const bobChatsAfter = await request(app)
            .post('/chat/getChats')
            .set(authHeader(bob.accessToken))
            .expect(200)
        const bobThreadAfter =
            bobChatsAfter.body.messages[alice.id] ||
            bobChatsAfter.body.messages[String(alice.id)]
        expect(bobThreadAfter.hasUnread).toBe(false)
        expect(bobThreadAfter.unreadCount).toBe(0)
    })

    test('markRead rejects invalid partnerId', async () => {
        const alice = await onboard(app, {
            email: 'alice-bad-mark@test.com',
            username: 'alicebad',
            phone: '5551110003',
        })

        await request(app)
            .post('/chat/markRead')
            .set(authHeader(alice.accessToken))
            .send({ partnerId: 'not-an-id' })
            .expect(400)
    })
})
