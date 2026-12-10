const request = require('supertest')
const { app } = require('../app')
const User = require('../models/userModels')
const Match = require('../models/matchModels')
const Image = require('../models/imageModels')
const {
    authHeader,
    clearDb,
    photoUrlFor,
    registerAndLogin,
    slimSurvey,
    startTestDb,
    stopTestDb,
} = require('./helpers')

describe('KAN-61 account settings', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('changePassword updates password and rejects wrong current password', async () => {
        const user = await registerAndLogin(app, {
            email: 'pw@test.com',
            password: 'oldpass',
        })

        await request(app)
            .post('/auth/changePassword')
            .set(authHeader(user.accessToken))
            .send({ currentPassword: 'wrong', newPassword: 'newpass' })
            .expect(401)

        const ok = await request(app)
            .post('/auth/changePassword')
            .set(authHeader(user.accessToken))
            .send({ currentPassword: 'oldpass', newPassword: 'newpass' })
            .expect(200)

        expect(ok.body.ok).toBe(true)
        expect(ok.body.message).toMatch(/password updated/i)

        await request(app)
            .post('/auth/login')
            .send({ email: 'pw@test.com', password: 'oldpass' })
            .expect(401)

        await request(app)
            .post('/auth/login')
            .send({ email: 'pw@test.com', password: 'newpass' })
            .expect(200)
    })

    test('survey remains usable for preference updates from settings', async () => {
        const user = await registerAndLogin(app)

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({
                ...slimSurvey,
                username: 'settings_user',
                bio: 'Updated from settings',
                cleanlinessPreferences: 'Very Important',
            })
            .expect(200)

        const dbUser = await User.findById(user.id)
        expect(dbUser.bio).toBe('Updated from settings')
        expect(dbUser.cleanlinessPreferences).toBe('Very Important')
        expect(dbUser.username).toBe('settings_user')
        expect(dbUser.isOnboarded).toBe(true)
    })

    test('deleteAccount removes user, matches, images, and clears cookies', async () => {
        const user = await registerAndLogin(app, {
            email: 'gone@test.com',
            password: 'bye-bye',
        })
        const other = await registerAndLogin(app, {
            email: 'stay@test.com',
            password: 'staypass',
        })

        await Image.create({
            owner: user.id,
            image: photoUrlFor(user.id),
        })
        await Match.create({
            from: user.id,
            to: other.id,
            isAMatch: true,
        })

        const res = await request(app)
            .post('/auth/deleteAccount')
            .set(authHeader(user.accessToken))
            .send({ password: 'bye-bye' })
            .expect(200)

        expect(res.body.ok).toBe(true)
        expect(res.headers['set-cookie']?.join(';') || '').toMatch(/accessToken=;/)

        expect(await User.findById(user.id)).toBeNull()
        expect(await Image.countDocuments({ owner: user.id })).toBe(0)
        expect(await Match.countDocuments({ from: user.id })).toBe(0)
        expect(await User.findById(other.id)).not.toBeNull()
    })
})
