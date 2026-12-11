const request = require('supertest')
const { app } = require('../app')
const User = require('../models/userModels')
const {
    instagramOEmbedUrl,
    isInstagramMissingPayload,
    setInstagramProfileFetch,
    setSocialLookupFetch,
} = require('../helpers/socialHandleLookup')
const {
    authHeader,
    clearDb,
    registerAndLogin,
    startTestDb,
    stopTestDb,
} = require('./helpers')

describe('KAN-144 identity-verified social handles', () => {
    beforeAll(async () => {
        process.env.ACCESS_TOKEN_SECRET = process.env.ACCESS_TOKEN_SECRET || 'test-access'
        process.env.REFRESH_TOKEN_SECRET = process.env.REFRESH_TOKEN_SECRET || 'test-refresh'
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        setInstagramProfileFetch(async (handle) => ({
            providerUserId: `ig:${handle}`,
            handle,
            biography: '',
            isPrivate: false,
            media: [],
        }))
        setSocialLookupFetch(async (url) => {
            const href = String(url)
            if (href.includes('instagram_oembed')) {
                if (href.includes('missing') || href.includes('fake') || href.includes('bebf')) {
                    return {
                        ok: false,
                        status: 400,
                        json: async () => ({
                            error: { message: 'The requested resource does not exist' },
                        }),
                    }
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ provider_name: 'Instagram', type: 'rich' }),
                }
            }
            if (href.includes('x.com/')) {
                const handle = decodeURIComponent(href.split('x.com/')[1] || '').toLowerCase()
                if (!handle || handle.includes('missing') || handle.includes('fake')) {
                    return { ok: false, status: 404, json: async () => ({}) }
                }
                return { ok: true, status: 200, json: async () => ({}) }
            }
            if (href.includes('tiktok.com/oembed')) {
                if (href.includes('missing') || href.includes('fake')) {
                    return { ok: false, status: 400, json: async () => ({}) }
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ author_name: 'PadPal', title: 'ok' }),
                }
            }
            return { ok: true, status: 200, json: async () => ({}) }
        })
    })

    afterEach(() => {
        setInstagramProfileFetch(null)
        setSocialLookupFetch(null)
    })

    async function verifiedUser(overrides = {}) {
        const user = await registerAndLogin(app, overrides)
        await User.updateOne({ _id: user.id }, { $set: { isVerified: true } })
        return user
    }

    test('rejects handle availability when identity is not verified', async () => {
        const user = await registerAndLogin(app)
        const res = await request(app)
            .get('/auth/social/instagram/handle/available')
            .query({ handle: 'padpal.ig' })
            .set(authHeader(user.accessToken))
            .expect(403)
        expect(res.body.error.message).toMatch(/identity/i)
    })

    test('availability returns true for a free real handle when verified', async () => {
        const user = await verifiedUser()
        const res = await request(app)
            .get('/auth/social/twitter/handle/available')
            .query({ handle: 'padpal_x' })
            .set(authHeader(user.accessToken))
            .expect(200)
        expect(res.body).toEqual({
            available: true,
            handle: 'padpal_x',
            provider: 'twitter',
        })
    })

    test('availability rejects a handle that does not exist on the platform', async () => {
        const user = await verifiedUser()
        const res = await request(app)
            .get('/auth/social/twitter/handle/available')
            .query({ handle: 'missing_x' })
            .set(authHeader(user.accessToken))
            .expect(404)
        expect(res.body.error.message).toMatch(/could not find/i)
    })

    test('availability accepts a real Instagram handle via oEmbed', async () => {
        const user = await verifiedUser()
        const res = await request(app)
            .get('/auth/social/instagram/handle/available')
            .query({ handle: 'heyabw' })
            .set(authHeader(user.accessToken))
            .expect(200)
        expect(res.body).toEqual({
            available: true,
            handle: 'heyabw',
            provider: 'instagram',
        })
    })

    test('availability rejects a nonexistent Instagram handle via oEmbed', async () => {
        const user = await verifiedUser()
        const res = await request(app)
            .get('/auth/social/instagram/handle/available')
            .query({ handle: 'bebfnowkfnekdnenwkcn' })
            .set(authHeader(user.accessToken))
            .expect(404)
        expect(res.body.error.message).toMatch(/could not find/i)
    })

    test('Instagram oEmbed URL never includes the app access token', () => {
        process.env.INSTAGRAM_APP_ID = '1968899557408661'
        process.env.INSTAGRAM_APP_SECRET = 'would-break-oembed'
        const url = instagramOEmbedUrl('heyabw')
        expect(url).toContain('instagram_oembed')
        expect(url).toContain('heyabw')
        expect(url).not.toContain('access_token')
        expect(isInstagramMissingPayload({
            error: { message: 'Invalid OAuth access token signature.', code: 190 },
        })).toBe(false)
        expect(isInstagramMissingPayload({
            error: {
                message: 'The requested resource does not exist',
                error_subcode: 2207045,
            },
        })).toBe(true)
    })

    test('OAuth 400 from Graph falls back instead of claiming the handle is missing', async () => {
        setSocialLookupFetch(async (url) => {
            if (String(url).includes('instagram_oembed')) {
                return {
                    ok: false,
                    status: 400,
                    json: async () => ({
                        error: {
                            message: 'Invalid OAuth access token signature.',
                            type: 'OAuthException',
                            code: 190,
                        },
                    }),
                }
            }
            return { ok: true, status: 200, json: async () => ({}) }
        })
        // scrape fallback is stubbed in beforeEach to succeed
        const user = await verifiedUser()
        const res = await request(app)
            .get('/auth/social/instagram/handle/available')
            .query({ handle: 'heyabw' })
            .set(authHeader(user.accessToken))
            .expect(200)
        expect(res.body.available).toBe(true)
    })

    test('saving a handle links the profile URL for a verified user', async () => {
        const user = await verifiedUser()
        const res = await request(app)
            .put('/auth/social/instagram/handle')
            .set(authHeader(user.accessToken))
            .send({ handle: '@PadPal.Ig' })
            .expect(200)

        expect(res.body.user.instagram).toBe('https://instagram.com/padpal.ig')
        expect(res.body.user.socialConnections.instagram.handle).toBe('padpal.ig')
        expect(res.body.user.socialConnections.instagram.method).toBe('handle')
        expect(res.body.user.socialConnections.instagram.profileUrl).toBe(
            'https://instagram.com/padpal.ig'
        )

        const saved = await User.findById(user.id)
        expect(saved.socialConnections.instagram.providerUserId).toBe(
            'handle:instagram:padpal.ig'
        )
    })

    test('refuses saving a nonexistent TikTok handle', async () => {
        const user = await verifiedUser()
        const res = await request(app)
            .put('/auth/social/tiktok/handle')
            .set(authHeader(user.accessToken))
            .send({ handle: 'fake.missing' })
            .expect(404)
        expect(res.body.error.message).toMatch(/could not find/i)
    })

    test('refuses a handle already claimed by another user', async () => {
        const first = await verifiedUser()
        const second = await verifiedUser({ email: 'second@test.com' })
        await request(app)
            .put('/auth/social/twitter/handle')
            .set(authHeader(first.accessToken))
            .send({ handle: 'taken_x' })
            .expect(200)

        const available = await request(app)
            .get('/auth/social/twitter/handle/available')
            .query({ handle: 'taken_x' })
            .set(authHeader(second.accessToken))
            .expect(200)
        expect(available.body.available).toBe(false)
        expect(available.body.reason).toBe('taken')

        const res = await request(app)
            .put('/auth/social/twitter/handle')
            .set(authHeader(second.accessToken))
            .send({ handle: 'taken_x' })
            .expect(409)
        expect(res.body.error.message).toMatch(/already linked/i)
    })

    test('rejects invalid twitter handles', async () => {
        const user = await verifiedUser()
        const res = await request(app)
            .put('/auth/social/twitter/handle')
            .set(authHeader(user.accessToken))
            .send({ handle: 'too-long-and-invalid!!' })
            .expect(400)
        expect(res.body.error.message).toMatch(/x handle/i)
    })

    test('saving a TikTok handle builds the profile URL', async () => {
        const user = await verifiedUser()
        const res = await request(app)
            .put('/auth/social/tiktok/handle')
            .set(authHeader(user.accessToken))
            .send({ handle: '@padpal.tt' })
            .expect(200)

        expect(res.body.user.tiktok).toBe('https://www.tiktok.com/@padpal.tt')
        expect(res.body.user.socialConnections.tiktok.handle).toBe('padpal.tt')
        expect(res.body.user.socialConnections.tiktok.method).toBe('handle')
    })
})
