process.env.NODE_ENV = 'test'

const request = require('supertest')
const { CONNECT_OPTIONS } = require('../helpers/initMongoDb')
const { startTestDb, stopTestDb, clearDb } = require('./helpers')

describe('connectMongo options', () => {
    test('forces IPv4 for Vercel → Atlas connectivity', () => {
        expect(CONNECT_OPTIONS).toEqual(
            expect.objectContaining({
                family: 4,
                serverSelectionTimeoutMS: expect.any(Number),
            })
        )
    })
})

describe('auth login behind a proxy', () => {
    let app

    beforeAll(async () => {
        await startTestDb()
        ;({ app } = require('../app'))
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('POST /auth/login with X-Forwarded-For returns 404/401 not 500', async () => {
        expect(app.get('trust proxy')).toBe(1)

        const res = await request(app)
            .post('/auth/login')
            .set('X-Forwarded-For', '203.0.113.10')
            .send({ email: 'nobody@example.com', password: 'wrongpass' })

        expect(res.status).not.toBe(500)
        expect([401, 404]).toContain(res.status)
        expect(res.body.error?.message).not.toMatch(/Internal server error/i)
    })
})
