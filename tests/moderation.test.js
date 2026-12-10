const request = require('supertest')
const { app } = require('../app')
const {
    authHeader,
    clearDb,
    registerAndLogin,
    startTestDb,
    stopTestDb,
} = require('./helpers')

describe('Moderation, health, rate-limit mounts (KAN-24/37/41)', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('GET /health reports ok when mongo is connected', async () => {
        const res = await request(app).get('/health').expect(200)
        expect(res.body.status).toBe('ok')
        expect(res.body.mongo).toBe('up')
        expect(typeof res.body.redisConfigured).toBe('boolean')
    })

    test('report and block a user; blocked user disappears from getUser', async () => {
        const reporter = await registerAndLogin(app, { email: 'reporter@test.com' })
        const target = await registerAndLogin(app, { email: 'target@test.com' })

        const reportRes = await request(app)
            .post('/moderation/report')
            .set(authHeader(reporter.accessToken))
            .send({
                targetType: 'user',
                targetUserId: target.id,
                reason: 'Harassment in chat',
            })
            .expect(201)

        expect(reportRes.body.report.targetUserId).toBe(target.id)
        expect(reportRes.body.report.reason).toBe('Harassment in chat')

        const blockRes = await request(app)
            .post('/moderation/block')
            .set(authHeader(reporter.accessToken))
            .send({ blockedUserId: target.id })
            .expect(201)

        expect(blockRes.body.block.blockedUserId).toBe(target.id)

        const blocksRes = await request(app)
            .get('/moderation/blocks')
            .set(authHeader(reporter.accessToken))
            .expect(200)

        expect(blocksRes.body.blocks).toHaveLength(1)
        expect(blocksRes.body.blocks[0].blockedUserId).toBe(target.id)

        await request(app)
            .post('/feed/getUser')
            .set(authHeader(reporter.accessToken))
            .send({ id: target.id })
            .expect(404)

        await request(app)
            .delete('/moderation/block')
            .set(authHeader(reporter.accessToken))
            .send({ blockedUserId: target.id })
            .expect(200)

        const unblocked = await request(app)
            .post('/feed/getUser')
            .set(authHeader(reporter.accessToken))
            .send({ id: target.id })
            .expect(200)

        expect(unblocked.body.user._id).toBe(target.id)
    })

    test('cannot report or block yourself', async () => {
        const user = await registerAndLogin(app)

        await request(app)
            .post('/moderation/report')
            .set(authHeader(user.accessToken))
            .send({
                targetType: 'user',
                targetUserId: user.id,
                reason: 'oops',
            })
            .expect(400)

        await request(app)
            .post('/moderation/block')
            .set(authHeader(user.accessToken))
            .send({ blockedUserId: user.id })
            .expect(400)
    })

    test('moderation routes require auth', async () => {
        await request(app)
            .post('/moderation/report')
            .send({
                targetType: 'user',
                targetUserId: '507f1f77bcf86cd799439011',
                reason: 'spam',
            })
            .expect(401)
    })
})
