/**
 * @fileoverview KAN-194: server-side PostHog events for sign-up, login, onboarding, swipes,
 * matches and messages, keyed by user id with no PII, plus the public config endpoint.
 */
const request = require('supertest')
const { app } = require('../app')
const { authHeader, clearDb, registerAndLogin, slimSurvey, startTestDb, stopTestDb } = require('./helpers')
const { publicAnalyticsConfig, track } = require('../helpers/analytics')
const Match = require('../models/matchModels')

const KEY = 'phc_test_project_key'
const HOST = 'https://ingest.example.test'
const PII_PATTERN = /@|5551234567|Test User|testpass|hello there/

/**
 * Captured PostHog payloads sent through the mocked fetch.
 * @returns Parsed capture bodies.
 */
function captured() {
    return global.fetch.mock.calls
        .filter(([url]) => String(url).startsWith(HOST))
        .map(([, init]) => JSON.parse(init.body))
}

/**
 * Captured events with a given name.
 * @param event - Event name.
 * @returns Matching payloads.
 */
function eventsNamed(event) {
    return captured().filter((payload) => payload.event === event)
}

/**
 * Waits for fire-and-forget sends to settle.
 * @returns Resolves on the next macrotask.
 */
function flush() {
    return new Promise((resolve) => setImmediate(resolve))
}

describe('KAN-194 product analytics', () => {
    const realFetch = global.fetch
    const previous = { key: process.env.POSTHOG_PROJECT_KEY, host: process.env.POSTHOG_HOST }

    beforeAll(startTestDb)

    afterAll(async () => {
        global.fetch = realFetch
        if (previous.key === undefined) delete process.env.POSTHOG_PROJECT_KEY
        else process.env.POSTHOG_PROJECT_KEY = previous.key
        if (previous.host === undefined) delete process.env.POSTHOG_HOST
        else process.env.POSTHOG_HOST = previous.host
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        process.env.POSTHOG_PROJECT_KEY = KEY
        process.env.POSTHOG_HOST = `${HOST}/`
        global.fetch = jest.fn(async () => ({ ok: true, status: 200 }))
    })

    test('config endpoint serves the public key and host, or nulls when off', async () => {
        const on = await request(app).get('/auth/analytics/config').expect(200)
        expect(on.body).toEqual({ key: KEY, host: HOST })

        delete process.env.POSTHOG_PROJECT_KEY
        const off = await request(app).get('/auth/analytics/config').expect(200)
        expect(off.body).toEqual({ key: null, host: null })
    })

    test('defaults the host to PostHog US cloud', () => {
        delete process.env.POSTHOG_HOST
        expect(publicAnalyticsConfig()).toEqual({ key: KEY, host: 'https://us.i.posthog.com' })
    })

    test('track is a no-op without a key or a user id', async () => {
        expect(track({ distinctId: 'abc', event: 'x' })).not.toBeNull()
        await flush()
        expect(track({ event: 'x' })).toBeNull()
        delete process.env.POSTHOG_PROJECT_KEY
        expect(track({ distinctId: 'abc', event: 'x' })).toBeNull()
        expect(captured()).toHaveLength(1)
    })

    test('a failed send never breaks the request', async () => {
        global.fetch = jest.fn(async () => {
            throw new Error('network down')
        })
        await registerAndLogin(app)
        await flush()
        expect(global.fetch).toHaveBeenCalled()
    })

    test('phone sign-up sends user_signed_up keyed by user id with no PII', async () => {
        const user = await registerAndLogin(app)
        await flush()

        const [signUp] = eventsNamed('user_signed_up')
        expect(signUp).toMatchObject({
            api_key: KEY,
            distinct_id: String(user.id),
            properties: {
                method: 'phone',
                app: 'api',
                $lib: 'padpal-api',
                $set_once: { signup_method: 'phone' },
            },
        })
        expect(global.fetch.mock.calls[0][0]).toBe(`${HOST}/i/v0/e/`)
        expect(JSON.stringify(captured())).not.toMatch(PII_PATTERN)
    })

    test('password login sends user_logged_in', async () => {
        const user = await registerAndLogin(app)
        await request(app)
            .post('/auth/login')
            .send({ email: user.email, password: user.password })
            .expect(200)
        await flush()

        expect(eventsNamed('user_logged_in')).toEqual([
            expect.objectContaining({ distinct_id: String(user.id), properties: expect.objectContaining({ method: 'password' }) }),
        ])
    })

    test('onboarding_completed fires once, on the save that finishes onboarding', async () => {
        const user = await registerAndLogin(app)
        await request(app).post('/auth/survey').set(authHeader(user.accessToken)).send(slimSurvey).expect(200)
        await request(app).post('/auth/survey').set(authHeader(user.accessToken)).send({ budget: [{ min: 900, max: 2000 }] }).expect(200)
        await flush()

        const completed = eventsNamed('onboarding_completed')
        expect(completed).toHaveLength(1)
        expect(completed[0]).toMatchObject({ distinct_id: String(user.id), properties: { $set: { is_onboarded: true } } })
        expect(JSON.stringify(captured())).not.toMatch(PII_PATTERN)
    })

    test('swipes record direction, and a mutual like sends matched for both users', async () => {
        const alex = await registerAndLogin(app, { phone: '5550000001' })
        const blake = await registerAndLogin(app, { phone: '5550000002' })

        await request(app).post('/match/saveMatch').set(authHeader(alex.accessToken)).send({ to: String(blake.id), isAMatch: true }).expect(200)
        await flush()
        expect(eventsNamed('swiped')).toEqual([
            expect.objectContaining({
                distinct_id: String(alex.id),
                properties: expect.objectContaining({ direction: 'like', target: 'user', matched: false }),
            }),
        ])
        expect(eventsNamed('matched')).toHaveLength(0)

        await request(app).post('/match/saveMatch').set(authHeader(blake.accessToken)).send({ to: String(alex.id), isAMatch: true }).expect(200)
        await flush()
        expect(eventsNamed('swiped')[1].properties).toMatchObject({ matched: true })
        expect(eventsNamed('matched').map((payload) => payload.distinct_id).sort()).toEqual(
            [String(alex.id), String(blake.id)].sort()
        )
    })

    test('a pass is recorded as direction pass', async () => {
        const alex = await registerAndLogin(app, { phone: '5550000003' })
        const blake = await registerAndLogin(app, { phone: '5550000004' })
        await request(app).post('/match/saveMatch').set(authHeader(alex.accessToken)).send({ to: String(blake.id), isAMatch: false }).expect(200)
        await flush()
        expect(eventsNamed('swiped')[0].properties).toMatchObject({ direction: 'pass', matched: false })
    })

    test('message_sent carries no message text', async () => {
        const alex = await registerAndLogin(app, { phone: '5550000005' })
        const blake = await registerAndLogin(app, { phone: '5550000006' })
        await request(app)
            .post('/chat/sendMessage')
            .set(authHeader(alex.accessToken))
            .send({ to: String(blake.id), message: 'hello there' })
            .expect(200)
        await flush()

        expect(eventsNamed('message_sent')).toEqual([
            expect.objectContaining({ distinct_id: String(alex.id), properties: expect.objectContaining({ conversation: 'direct' }) }),
        ])
        expect(JSON.stringify(captured())).not.toMatch(PII_PATTERN)
    })

    test('a 5xx sends $exception with the route pattern and no request body', async () => {
        const alex = await registerAndLogin(app, { phone: '5550000007' })
        const spy = jest.spyOn(Match, 'findOneAndUpdate').mockRejectedValueOnce(new Error('db exploded'))
        process.env.VERCEL_DEPLOYMENT_ID = 'dpl_test'
        try {
            await request(app)
                .post('/match/saveMatch')
                .set(authHeader(alex.accessToken))
                .send({ to: '64b000000000000000000001', isAMatch: true, secret: 'hello there' })
                .expect(500)
        } finally {
            spy.mockRestore()
            delete process.env.VERCEL_DEPLOYMENT_ID
        }
        await flush()

        const [exception] = eventsNamed('$exception')
        expect(exception).toMatchObject({
            distinct_id: String(alex.id),
            properties: {
                app: 'api',
                route: '/match/saveMatch',
                method: 'POST',
                status: 500,
                deployment: 'dpl_test',
                $exception_list: [expect.objectContaining({ type: 'Error', value: 'db exploded' })],
            },
        })
        expect(exception.properties.$exception_list[0].stacktrace.frames.length).toBeGreaterThan(0)
        expect(JSON.stringify(captured())).not.toMatch(PII_PATTERN)
    })

    test('4xx errors are not reported', async () => {
        const alex = await registerAndLogin(app, { phone: '5550000008' })
        await request(app).post('/match/saveMatch').set(authHeader(alex.accessToken)).send({ to: 'nope' }).expect(400)
        await flush()
        expect(eventsNamed('$exception')).toHaveLength(0)
    })
})
