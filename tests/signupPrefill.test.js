/**
 * @fileoverview KAN-193: onboarding prefill (username suggestion + sign-in photo import).
 */

jest.mock('../helpers/storage', () => ({
    ...jest.requireActual('../helpers/storage'),
    uploadProfileImageBuffer: jest.fn(async ({ userId }) => ({
        imageUrl: `https://blob.example/profiles/${userId}/google.jpg`,
        key: `profiles/${userId}/google.jpg`,
    })),
}))

const request = require('supertest')
const { app } = require('../app')
const { authHeader, clearDb, startTestDb, stopTestDb } = require('./helpers')
const { signAccessToken } = require('../helpers/jwtHelper')
const { uploadProfileImageBuffer } = require('../helpers/storage')
const { largerPhotoUrl, isAllowedProviderPhotoUrl } = require('../helpers/ssoPhoto')
const { usernameBase } = require('../helpers/signupPrefill')
const User = require('../models/userModels')

const PICTURE = 'https://lh3.googleusercontent.com/a/abc=s96-c'

/**
 * Creates a user and returns auth headers for it.
 * @param fields - User fields.
 * @returns `{ user, headers }`.
 */
async function createUser(fields) {
    const user = await User.create({ password: 'secret', ...fields })
    const headers = authHeader(await signAccessToken(user.id))
    return { user, headers }
}

describe('KAN-193 onboarding prefill', () => {
    const realFetch = global.fetch

    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        global.fetch = realFetch
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        uploadProfileImageBuffer.mockClear()
        global.fetch = jest.fn(async () => ({
            ok: true,
            headers: { get: () => 'image/jpeg' },
            arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        }))
    })

    test('suggests a username from the name and imports the Google photo once', async () => {
        const { user, headers } = await createUser({
            email: 'sam.lee@gmail.com',
            name: 'Sam Lee',
            ssoAccounts: [{ provider: 'google', sub: 'g1', picture: PICTURE }],
        })

        const first = await request(app).post('/auth/prefill').set(headers).expect(200)
        expect(first.body).toEqual({
            username: 'sam_lee',
            photoUrl: `https://blob.example/profiles/${user.id}/google.jpg`,
        })
        expect(global.fetch).toHaveBeenCalledWith(
            'https://lh3.googleusercontent.com/a/abc=s1024-c',
            expect.anything()
        )

        const second = await request(app).post('/auth/prefill').set(headers).expect(200)
        expect(second.body.photoUrl).toBe(first.body.photoUrl)
        expect(uploadProfileImageBuffer).toHaveBeenCalledTimes(1)
    })

    test('adds digits when the username is taken, and skips users who already have one', async () => {
        await User.create({ email: 'x@test.com', password: 'secret', username: 'sam_lee' })
        const { headers } = await createUser({ email: 'a@users.padpal.local', name: 'Sam Lee' })
        const res = await request(app).post('/auth/prefill').set(headers).expect(200)
        expect(res.body.username).toMatch(/^sam_lee\d{2,3}$/)
        expect(res.body.photoUrl).toBeNull()

        const named = await createUser({ email: 'b@test.com', name: 'Pat', username: 'pat_x' })
        const done = await request(app).post('/auth/prefill').set(named.headers).expect(200)
        expect(done.body.username).toBeNull()
    })

    test('a photo that fails to load is skipped, not an error', async () => {
        global.fetch = jest.fn(async () => ({ ok: false, headers: { get: () => 'text/html' } }))
        const { headers } = await createUser({
            email: 'c@test.com',
            name: 'Chris',
            ssoAccounts: [{ provider: 'google', sub: 'g2', picture: PICTURE }],
        })
        const res = await request(app).post('/auth/prefill').set(headers).expect(200)
        expect(res.body).toEqual({ username: 'chris', photoUrl: null })
    })

    test('only fetches https photos from Google', async () => {
        expect(isAllowedProviderPhotoUrl(PICTURE)).toBe(true)
        expect(isAllowedProviderPhotoUrl('http://lh3.googleusercontent.com/a')).toBe(false)
        expect(isAllowedProviderPhotoUrl('https://evil.example/googleusercontent.com')).toBe(false)
        expect(isAllowedProviderPhotoUrl('https://169.254.169.254/latest')).toBe(false)
        expect(largerPhotoUrl('https://x.googleusercontent.com/a')).toBe('https://x.googleusercontent.com/a')
        expect(usernameBase('Jo')).toBe('')
        expect(usernameBase('María-José O.')).toBe('mar_a_jos_o')
    })

    test('requires a session', async () => {
        await request(app).post('/auth/prefill').expect(401)
    })
})
