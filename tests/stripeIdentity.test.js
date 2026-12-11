const crypto = require('crypto')
const request = require('supertest')
const { app } = require('../app')
const User = require('../models/userModels')
const { IdentityBudget, IdentityCheck } = require('../models/identityCheck')
const { setStripeFetch } = require('../helpers/stripeIdentity')
const {
    authHeader,
    clearDb,
    registerAndLogin,
    startTestDb,
    stopTestDb,
} = require('./helpers')

const WEBHOOK_SECRET = 'whsec_test'

function sign(payload, secret = WEBHOOK_SECRET, timestamp = Math.floor(Date.now() / 1000)) {
    const signature = crypto
        .createHmac('sha256', secret)
        .update(`${timestamp}.${payload}`)
        .digest('hex')
    return `t=${timestamp},v1=${signature}`
}

describe('KAN-128 Stripe Identity', () => {
    beforeAll(async () => {
        process.env.STRIPE_SECRET_KEY = 'sk_test_identity'
        process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
        await startTestDb()
    })

    afterAll(async () => {
        setStripeFetch(null)
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        setStripeFetch(async (url) => {
            const path = String(url)
            if (path.endsWith('/identity/verification_sessions')) {
                return {
                    ok: true,
                    json: async () => ({
                        id: 'vs_test_1',
                        url: 'https://verify.stripe.com/start/vs_test_1',
                        status: 'requires_input',
                    }),
                }
            }
            return {
                ok: true,
                json: async () => ({
                    id: 'vs_test_1',
                    url: 'https://verify.stripe.com/start/vs_test_1',
                    status: 'requires_input',
                }),
            }
        })
    })

    test('creates one hosted session and refuses a second for the same account', async () => {
        const user = await registerAndLogin(app)
        const created = await request(app)
            .post('/auth/identity/session')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(200)

        expect(created.body.url).toBe('https://verify.stripe.com/start/vs_test_1')

        const again = await request(app)
            .post('/auth/identity/session')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(200)
        expect(again.body.url).toBe('https://verify.stripe.com/start/vs_test_1')

        const checks = await IdentityCheck.countDocuments({ userId: user.id })
        expect(checks).toBe(1)
        const budget = await IdentityBudget.findById('beta')
        expect(budget.consumed).toBe(1)
    })

    test('stops before a 54th session', async () => {
        await IdentityBudget.create({ _id: 'beta', consumed: 53 })
        const user = await registerAndLogin(app)
        const response = await request(app)
            .post('/auth/identity/session')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(403)
        expect(response.body.error.message).toMatch(/paused for beta/)
        expect(await IdentityCheck.countDocuments()).toBe(0)
    })

    test('a verified webhook sets isVerified and a bad signature does not', async () => {
        const user = await registerAndLogin(app)
        await request(app)
            .post('/auth/identity/session')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(200)

        const event = JSON.stringify({
            type: 'identity.verification_session.verified',
            data: {
                object: {
                    id: 'vs_test_1',
                    status: 'verified',
                    metadata: { userId: String(user.id) },
                },
            },
        })

        await request(app)
            .post('/auth/stripe/webhook')
            .set('Content-Type', 'application/json')
            .set('stripe-signature', sign(event, 'wrong'))
            .send(event)
            .expect(400)

        let dbUser = await User.findById(user.id)
        expect(dbUser.isVerified).toBe(false)

        await request(app)
            .post('/auth/stripe/webhook')
            .set('Content-Type', 'application/json')
            .set('stripe-signature', sign(event))
            .send(event)
            .expect(200)

        dbUser = await User.findById(user.id)
        expect(dbUser.isVerified).toBe(true)
        expect(dbUser.identityVerifiedAt).toBeTruthy()
    })
})
