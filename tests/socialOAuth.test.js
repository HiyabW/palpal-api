const request = require('supertest')
const { app } = require('../app')
const User = require('../models/userModels')
const {
    buildAuthorizeUrl,
    setSocialFetch,
    signState,
} = require('../helpers/socialOAuth')
const {
    authHeader,
    clearDb,
    registerAndLogin,
    startTestDb,
    stopTestDb,
} = require('./helpers')

describe('KAN-141 social OAuth (X)', () => {
    beforeAll(async () => {
        process.env.ACCESS_TOKEN_SECRET = process.env.ACCESS_TOKEN_SECRET || 'test-access'
        process.env.REFRESH_TOKEN_SECRET = process.env.REFRESH_TOKEN_SECRET || 'test-refresh'
        process.env.SOCIAL_OAUTH_STATE_SECRET = 'social-state-test'
        process.env.SOCIAL_OAUTH_API_BASE = 'https://api.test'
        process.env.SOCIAL_OAUTH_RETURN_URL =
            'https://web.test/viewProfile?settings=1&panel=socials'
        process.env.TWITTER_CLIENT_ID = 'x-client'
        process.env.TWITTER_CLIENT_SECRET = 'x-secret'
        await startTestDb()
    })

    afterAll(async () => {
        setSocialFetch(null)
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        setSocialFetch(null)
    })

    test('start returns a Twitter authorize URL with PKCE', async () => {
        const user = await registerAndLogin(app)
        const res = await request(app)
            .get('/auth/social/twitter/start')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(res.body.url).toContain('https://twitter.com/i/oauth2/authorize')
        expect(res.body.url).toContain('code_challenge_method=S256')
        expect(res.body.url).toContain('client_id=x-client')
    })

    test('rejects unsupported providers', async () => {
        const user = await registerAndLogin(app)
        const res = await request(app)
            .get('/auth/social/tiktok/start')
            .set(authHeader(user.accessToken))
            .expect(400)
        expect(res.body.error.message).toMatch(/unsupported/i)
    })

    test('Twitter callback stores connection using PKCE verifier from state', async () => {
        const user = await registerAndLogin(app)
        const started = buildAuthorizeUrl('twitter', { userId: user.id })
        const state = new URL(started.url).searchParams.get('state')

        setSocialFetch(async (url) => {
            const path = String(url)
            if (path.includes('/2/oauth2/token')) {
                return {
                    ok: true,
                    json: async () => ({ access_token: 'x-token' }),
                }
            }
            if (path.includes('/2/users/me')) {
                return {
                    ok: true,
                    json: async () => ({
                        data: { id: 'x-42', username: 'padpal_x' },
                    }),
                }
            }
            throw new Error(`Unexpected fetch ${path}`)
        })

        const res = await request(app)
            .get('/auth/social/twitter/callback')
            .query({ code: 'x-code', state })
            .expect(302)

        expect(res.headers.location).toContain('status=connected')
        const saved = await User.findById(user.id)
        expect(saved.socialConnections.twitter.providerUserId).toBe('x-42')
        expect(saved.twitter).toBe('https://x.com/padpal_x')
    })

    test('refuses linking the same X account to a second PadPal user', async () => {
        const first = await registerAndLogin(app)
        const second = await registerAndLogin(app, { email: 'second@test.com' })
        await User.updateOne(
            { _id: first.id },
            {
                $set: {
                    'socialConnections.twitter': {
                        providerUserId: 'x-shared',
                        handle: 'taken',
                        profileUrl: 'https://x.com/taken',
                        verifiedAt: new Date(),
                        method: 'oauth',
                    },
                    twitter: 'https://x.com/taken',
                },
            }
        )

        const state = signState({
            userId: String(second.id),
            provider: 'twitter',
            codeVerifier: 'verifier',
            exp: Date.now() + 60_000,
        })
        setSocialFetch(async (url) => {
            const path = String(url)
            if (path.includes('/2/oauth2/token')) {
                return {
                    ok: true,
                    json: async () => ({ access_token: 't' }),
                }
            }
            if (path.includes('/2/users/me')) {
                return {
                    ok: true,
                    json: async () => ({
                        data: { id: 'x-shared', username: 'taken' },
                    }),
                }
            }
            throw new Error(`Unexpected fetch ${path}`)
        })

        const res = await request(app)
            .get('/auth/social/twitter/callback')
            .query({ code: 'c', state })
            .expect(302)
        expect(res.headers.location).toContain('status=conflict')

        const saved = await User.findById(second.id)
        expect(saved.socialConnections?.twitter?.providerUserId).toBeFalsy()
    })

    test('disconnect clears OAuth connection and legacy field', async () => {
        const user = await registerAndLogin(app)
        await User.updateOne(
            { _id: user.id },
            {
                $set: {
                    'socialConnections.twitter': {
                        providerUserId: 'x-1',
                        handle: 'bye',
                        profileUrl: 'https://x.com/bye',
                        verifiedAt: new Date(),
                    },
                    twitter: 'https://x.com/bye',
                },
            }
        )

        const res = await request(app)
            .delete('/auth/social/twitter')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(res.body.user.socialConnections.twitter).toBeNull()
        expect(res.body.user.twitter).toBe('')

        const saved = await User.findById(user.id)
        expect(saved.socialConnections?.twitter?.providerUserId).toBeFalsy()
        expect(saved.twitter).toBe('')
    })

    test('profile PATCH ignores client-supplied social URL fields', async () => {
        const user = await registerAndLogin(app)
        await User.updateOne(
            { _id: user.id },
            { $set: { instagram: 'https://instagram.com/seed' } }
        )

        const res = await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({
                bio: 'still ok',
                instagram: 'https://instagram.com/attacker',
                twitter: 'https://x.com/attacker',
                tiktok: 'https://tiktok.com/@attacker',
            })
            .expect(200)

        expect(res.body.user.bio).toBe('still ok')
        const saved = await User.findById(user.id)
        expect(saved.instagram).toBe('https://instagram.com/seed')
        expect(saved.twitter || '').toBe('')
        expect(saved.tiktok || '').toBe('')
    })
})
