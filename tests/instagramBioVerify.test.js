const request = require('supertest')
const { app } = require('../app')
const User = require('../models/userModels')
const { setInstagramProfileFetch } = require('../helpers/instagramPublicProfile')
const {
    authHeader,
    clearDb,
    registerAndLogin,
    startTestDb,
    stopTestDb,
} = require('./helpers')

describe('KAN-143 Instagram bio-code verify', () => {
    beforeAll(async () => {
        process.env.ACCESS_TOKEN_SECRET = process.env.ACCESS_TOKEN_SECRET || 'test-access'
        process.env.REFRESH_TOKEN_SECRET = process.env.REFRESH_TOKEN_SECRET || 'test-refresh'
        await startTestDb()
    })

    afterAll(async () => {
        setInstagramProfileFetch(null)
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        setInstagramProfileFetch(null)
    })

    test('bio start issues a code for a normalized handle', async () => {
        const user = await registerAndLogin(app)
        const res = await request(app)
            .post('/auth/social/instagram/bio/start')
            .set(authHeader(user.accessToken))
            .send({ handle: '@PadPal.Ig' })
            .expect(200)

        expect(res.body.handle).toBe('padpal.ig')
        expect(res.body.code).toMatch(/^pp-[a-z0-9]{6}$/)
        expect(new Date(res.body.expiresAt).getTime()).toBeGreaterThan(Date.now())

        const saved = await User.findById(user.id)
        expect(saved.instagramBioChallenge.handle).toBe('padpal.ig')
        expect(saved.instagramBioChallenge.code).toBe(res.body.code)
    })

    test('bio start rejects invalid handles', async () => {
        const user = await registerAndLogin(app)
        const res = await request(app)
            .post('/auth/social/instagram/bio/start')
            .set(authHeader(user.accessToken))
            .send({ handle: 'bad handle!' })
            .expect(400)
        expect(res.body.error.message).toMatch(/handle/i)
    })

    test('bio verify links Instagram when public bio contains the code and stores feed snapshot', async () => {
        const user = await registerAndLogin(app)
        const started = await request(app)
            .post('/auth/social/instagram/bio/start')
            .set(authHeader(user.accessToken))
            .send({ handle: 'padpal.ig' })
            .expect(200)

        setInstagramProfileFetch(async (handle) => {
            expect(handle).toBe('padpal.ig')
            return {
                providerUserId: '198877',
                handle: 'padpal.ig',
                biography: `Roommates welcome ${started.body.code}`,
                isPrivate: false,
                media: [
                    {
                        id: 'm1',
                        permalink: 'https://www.instagram.com/p/AAA/',
                        thumbnailUrl: 'https://cdn.test/1.jpg',
                    },
                    {
                        id: 'm2',
                        permalink: 'https://www.instagram.com/p/BBB/',
                        thumbnailUrl: 'https://cdn.test/2.jpg',
                    },
                ],
            }
        })

        const res = await request(app)
            .post('/auth/social/instagram/bio/verify')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(res.body.user.socialConnections.instagram.handle).toBe('padpal.ig')
        expect(res.body.user.socialConnections.instagram.feedSnapshot).toHaveLength(2)
        expect(res.body.user.socialConnections.instagram.feedSnapshot[0].permalink).toContain(
            '/p/AAA/'
        )
        expect(res.body.user.instagram).toBe('https://instagram.com/padpal.ig')

        const saved = await User.findById(user.id)
        expect(saved.socialConnections.instagram.method).toBe('bio_code')
        expect(saved.socialConnections.instagram.feedSnapshot).toHaveLength(2)
        expect(saved.instagramBioChallenge).toBeFalsy()
    })

    test('bio verify fails when the code is missing from the bio', async () => {
        const user = await registerAndLogin(app)
        await request(app)
            .post('/auth/social/instagram/bio/start')
            .set(authHeader(user.accessToken))
            .send({ handle: 'padpal.ig' })
            .expect(200)

        setInstagramProfileFetch(async () => ({
            providerUserId: '198877',
            handle: 'padpal.ig',
            biography: 'no code here',
            isPrivate: false,
            media: [],
        }))

        const res = await request(app)
            .post('/auth/social/instagram/bio/verify')
            .set(authHeader(user.accessToken))
            .expect(400)
        expect(res.body.error.message).toMatch(/bio/i)
    })

    test('bio verify fails for private profiles', async () => {
        const user = await registerAndLogin(app)
        await request(app)
            .post('/auth/social/instagram/bio/start')
            .set(authHeader(user.accessToken))
            .send({ handle: 'padpal.ig' })
            .expect(200)

        setInstagramProfileFetch(async () => ({
            providerUserId: '198877',
            handle: 'padpal.ig',
            biography: 'secret',
            isPrivate: true,
            media: [],
        }))

        const res = await request(app)
            .post('/auth/social/instagram/bio/verify')
            .set(authHeader(user.accessToken))
            .expect(400)
        expect(res.body.error.message).toMatch(/public/i)
    })

    test('refresh-snapshot updates feed media for a verified Instagram connection', async () => {
        const user = await registerAndLogin(app)
        await User.findByIdAndUpdate(user.id, {
            $set: {
                'socialConnections.instagram': {
                    providerUserId: '198877',
                    handle: 'padpal.ig',
                    profileUrl: 'https://instagram.com/padpal.ig',
                    verifiedAt: new Date(),
                    method: 'bio_code',
                    feedSnapshot: [],
                    snapshotAt: new Date(),
                },
                instagram: 'https://instagram.com/padpal.ig',
            },
        })

        setInstagramProfileFetch(async () => ({
            providerUserId: '198877',
            handle: 'padpal.ig',
            biography: 'ok',
            isPrivate: false,
            media: [
                {
                    id: 'm9',
                    permalink: 'https://www.instagram.com/p/ZZZ/',
                    thumbnailUrl: 'https://cdn.test/9.jpg',
                },
            ],
        }))

        const res = await request(app)
            .post('/auth/social/instagram/bio/refresh-snapshot')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(res.body.user.socialConnections.instagram.feedSnapshot).toHaveLength(1)
        expect(res.body.user.socialConnections.instagram.feedSnapshot[0].id).toBe('m9')
    })

    test('OAuth start rejects Instagram (bio-code only)', async () => {
        const user = await registerAndLogin(app)
        const res = await request(app)
            .get('/auth/social/instagram/start')
            .set(authHeader(user.accessToken))
            .expect(400)
        expect(res.body.error.message).toMatch(/bio/i)
    })
})
