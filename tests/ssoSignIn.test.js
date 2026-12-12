const crypto = require('crypto')
const jwt = require('jsonwebtoken')
const request = require('supertest')
const { app } = require('../app')
const { authHeader, clearDb, slimSurvey, startTestDb, stopTestDb } = require('./helpers')
const { signAccessToken } = require('../helpers/jwtHelper')
const User = require('../models/userModels')

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const KID = 'test-kid'
const NONCE = 'nonce-0123456789abcdef'
const GOOGLE_AUD = 'web-client.apps.googleusercontent.com'
const APPLE_AUD = 'com.padpal.web'

function idToken(overrides = {}, { issuer = 'https://accounts.google.com', audience = GOOGLE_AUD } = {}) {
    return jwt.sign(
        { sub: 'google-sub-1', email: 'sam@example.com', email_verified: true, nonce: NONCE, ...overrides },
        privateKey,
        { algorithm: 'RS256', keyid: KID, issuer, audience, expiresIn: '5m' }
    )
}

function signIn(body) {
    return request(app).post('/auth/sso').send({ provider: 'google', nonce: NONCE, ...body })
}

describe('KAN-182 Sign in with Apple and Google', () => {
    const realFetch = global.fetch
    const ENV_KEYS = ['APPLE_CLIENT_IDS', 'GOOGLE_CLIENT_IDS', 'GOOGLE_IOS_CLIENT_ID', 'SSO_APPLE_ENABLED', 'SSO_GOOGLE_ENABLED']
    const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

    beforeAll(async () => {
        await startTestDb()
        await User.syncIndexes()
        const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }
        global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ keys: [jwk] }) }))
    })

    afterAll(async () => {
        global.fetch = realFetch
        for (const key of ENV_KEYS) {
            if (previous[key] === undefined) delete process.env[key]
            else process.env[key] = previous[key]
        }
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        process.env.GOOGLE_CLIENT_IDS = GOOGLE_AUD
        delete process.env.GOOGLE_IOS_CLIENT_ID
        process.env.APPLE_CLIENT_IDS = `${APPLE_AUD},com.padpal.app`
        process.env.SSO_GOOGLE_ENABLED = '1'
        process.env.SSO_APPLE_ENABLED = 'true'
    })

    test('feature flags switch providers off even when IDs are set', async () => {
        delete process.env.SSO_APPLE_ENABLED
        process.env.SSO_GOOGLE_ENABLED = '0'
        const config = await request(app).get('/auth/sso/config')
        expect(config.body).toEqual({ apple: null, google: null })
        const res = await signIn({ idToken: idToken() })
        expect(res.status).toBe(503)
        expect(await User.countDocuments()).toBe(0)
    })

    test('config lists only configured providers', async () => {
        delete process.env.APPLE_CLIENT_IDS
        const res = await request(app).get('/auth/sso/config')
        expect(res.body).toEqual({ apple: null, google: { clientId: GOOGLE_AUD } })
    })

    test('iOS client ID is shared in config and accepted as an audience', async () => {
        const iosAud = 'ios-client.apps.googleusercontent.com'
        process.env.GOOGLE_IOS_CLIENT_ID = iosAud
        const config = await request(app).get('/auth/sso/config')
        expect(config.body.google).toEqual({ clientId: GOOGLE_AUD, iosClientId: iosAud })
        const res = await signIn({ idToken: idToken({}, { audience: iosAud }) })
        expect(res.status).toBe(200)
    })

    test('iOS client ID alone does not switch Google on', async () => {
        delete process.env.GOOGLE_CLIENT_IDS
        process.env.GOOGLE_IOS_CLIENT_ID = 'ios-client.apps.googleusercontent.com'
        const config = await request(app).get('/auth/sso/config')
        expect(config.body.google).toBeNull()
    })

    test('unconfigured provider is unavailable', async () => {
        delete process.env.GOOGLE_CLIENT_IDS
        const res = await signIn({ idToken: idToken() })
        expect(res.status).toBe(503)
    })

    test('first sign-in creates an account, later ones log in', async () => {
        const first = await signIn({ idToken: idToken(), name: 'Sam' })
        expect(first.status).toBe(200)
        expect(first.body.created).toBe(true)
        expect(first.headers['set-cookie'].join(';')).toContain('accessToken=')

        const user = await User.findById(first.body.id).select('+ssoAccounts')
        expect(user.email).toBe('sam@example.com')
        expect(user.name).toBe('Sam')
        expect(user.ssoAccounts[0]).toMatchObject({ provider: 'google', sub: 'google-sub-1' })

        const second = await signIn({ idToken: idToken() })
        expect(second.body).toMatchObject({ id: first.body.id, created: false })
        expect(await User.countDocuments()).toBe(1)
    })

    test('never duplicates or takes over a password account with the same email', async () => {
        const existing = await User.create({ email: 'sam@example.com', password: 'secret', phone: '5555550100' })
        for (const overrides of [{}, { email_verified: false }]) {
            const res = await signIn({ idToken: idToken(overrides) })
            expect(res.status).toBe(409)
            expect(res.body.error.code).toBe('SSO_ACCOUNT_EXISTS')
            expect(res.headers['set-cookie']).toBeUndefined()
        }
        expect(await User.countDocuments()).toBe(1)
        const after = await User.findById(existing._id).select('+ssoAccounts')
        expect(after.ssoAccounts).toBeUndefined()
    })

    test('password log-in then link connects Google to the existing account', async () => {
        const existing = await User.create({ email: 'sam@example.com', password: 'secret', phone: '5555550100' })
        const token = await signAccessToken(String(existing._id))
        const link = await request(app)
            .post('/auth/sso/link')
            .set(authHeader(token))
            .send({ provider: 'google', idToken: idToken(), nonce: NONCE })
        expect(link.status).toBe(200)
        expect(link.body).toEqual({ linked: true })

        const res = await signIn({ idToken: idToken() })
        expect(res.status).toBe(200)
        expect(res.body).toMatchObject({ id: String(existing._id), created: false })
        expect(await User.countDocuments()).toBe(1)
    })

    test('link refuses an identity already connected to another account', async () => {
        await signIn({ idToken: idToken() })
        const other = await User.create({ email: 'other@example.com', password: 'secret' })
        const res = await request(app)
            .post('/auth/sso/link')
            .set(authHeader(await signAccessToken(String(other._id))))
            .send({ provider: 'google', idToken: idToken(), nonce: NONCE })
        expect(res.status).toBe(409)
    })

    test('link requires a signed-in user', async () => {
        const res = await request(app)
            .post('/auth/sso/link')
            .send({ provider: 'google', idToken: idToken(), nonce: NONCE })
        expect(res.status).toBe(401)
    })

    test('a second verified provider links to an SSO account with the same email', async () => {
        const first = await signIn({ idToken: idToken() })
        const res = await signIn({ idToken: idToken({ sub: 'google-sub-2' }) })
        expect(res.body).toMatchObject({ id: first.body.id, created: false })
    })

    test('an unverified email never claims a real address on a new account', async () => {
        const res = await signIn({ idToken: idToken({ email_verified: false }) })
        expect(res.body.created).toBe(true)
        const user = await User.findById(res.body.id)
        expect(user.email).toMatch(/@users\.padpal\.local$/)
    })

    test('accepts Apple tokens with a hashed nonce for the bundle ID', async () => {
        const hashed = crypto.createHash('sha256').update(NONCE).digest('hex')
        const token = idToken(
            { sub: 'apple-sub', email: 'relay@privaterelay.appleid.com', email_verified: 'true', nonce: hashed },
            { issuer: 'https://appleid.apple.com', audience: 'com.padpal.app' }
        )
        const res = await signIn({ provider: 'apple', idToken: token })
        expect(res.status).toBe(200)
        expect(res.body.created).toBe(true)
    })

    test('rejects a wrong audience, nonce, issuer or signature', async () => {
        const forged = jwt.sign({ sub: 'x', nonce: NONCE }, crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey, {
            algorithm: 'RS256', keyid: KID, issuer: 'https://accounts.google.com', audience: GOOGLE_AUD,
        })
        const cases = [
            idToken({}, { audience: 'someone-else' }),
            idToken({ nonce: 'other-nonce-0123456789' }),
            idToken({}, { issuer: 'https://evil.example.com' }),
            forged,
        ]
        for (const token of cases) {
            const res = await signIn({ idToken: token })
            expect(res.status).toBe(401)
        }
        expect(await User.countDocuments()).toBe(0)
    })

    test('SSO accounts finish onboarding without a phone number', async () => {
        const res = await signIn({ idToken: idToken() })
        const { phone, ...survey } = slimSurvey
        const accessToken = await signAccessToken(res.body.id)
        const surveyRes = await request(app)
            .post('/auth/survey')
            .set(authHeader(accessToken))
            .send(survey)
            .expect(200)
        expect(surveyRes.body.isOnboarded).toBe(true)
    })
})
