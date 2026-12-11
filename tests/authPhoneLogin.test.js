const request = require('supertest')
const { app } = require('../app')
const {
    clearDb,
    registerAndLogin,
    startTestDb,
    stopTestDb,
} = require('./helpers')
const User = require('../models/userModels')
const { enforceUniquePhoneEnabled } = require('../helpers/uniquePhone')

describe('KAN-149 phone/username login and unique phone flag', () => {
    const previousFlag = process.env.ENFORCE_UNIQUE_PHONE

    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        if (previousFlag === undefined) delete process.env.ENFORCE_UNIQUE_PHONE
        else process.env.ENFORCE_UNIQUE_PHONE = previousFlag
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        delete process.env.ENFORCE_UNIQUE_PHONE
    })

    test('register without email stores phone and synthetic email', async () => {
        const res = await request(app)
            .post('/auth/register')
            .send({
                password: 'secret1',
                phone: '6614768388',
                name: 'Test',
            })
            .expect(200)

        expect(res.body.id).toBeTruthy()
        const user = await User.findById(res.body.id)
        expect(user.phone).toBe('6614768388')
        expect(user.email).toMatch(/@users\.padpal\.local$/)
    })

    test('login with phone number', async () => {
        await registerAndLogin(app, {
            email: 'phoneuser@test.com',
            phone: '6614768388',
            password: 'secret1',
        })

        const login = await request(app)
            .post('/auth/login')
            .send({ login: '6614768388', password: 'secret1' })
            .expect(200)

        expect(login.body.id).toBeTruthy()
    })

    test('login with username', async () => {
        const { id } = await registerAndLogin(app, {
            email: 'nameuser@test.com',
            phone: '5559876543',
            password: 'secret1',
        })

        await User.findByIdAndUpdate(id, { username: 'coolroomie' })

        const login = await request(app)
            .post('/auth/login')
            .send({ login: 'coolroomie', password: 'secret1' })
            .expect(200)

        expect(login.body.id).toBeTruthy()
    })

    test('legacy email login still works', async () => {
        await registerAndLogin(app, {
            email: 'legacy@test.com',
            phone: '5551112222',
            password: 'secret1',
        })

        const login = await request(app)
            .post('/auth/login')
            .send({ email: 'legacy@test.com', password: 'secret1' })
            .expect(200)

        expect(login.body.id).toBeTruthy()
    })

    test('unique phone flag off allows duplicate phones on register', async () => {
        expect(enforceUniquePhoneEnabled()).toBe(false)

        await request(app)
            .post('/auth/register')
            .send({ password: 'secret1', phone: '6614768388', name: 'A' })
            .expect(200)

        await request(app)
            .post('/auth/register')
            .send({ password: 'secret2', phone: '6614768388', name: 'B' })
            .expect(200)

        const count = await User.countDocuments({ phone: '6614768388' })
        expect(count).toBe(2)
    })

    test('unique phone flag on rejects duplicate phones on register', async () => {
        process.env.ENFORCE_UNIQUE_PHONE = '1'
        expect(enforceUniquePhoneEnabled()).toBe(true)

        await request(app)
            .post('/auth/register')
            .send({ password: 'secret1', phone: '6614768388', name: 'A' })
            .expect(200)

        const conflict = await request(app)
            .post('/auth/register')
            .send({ password: 'secret2', phone: '6614768388', name: 'B' })
            .expect(409)

        expect(conflict.body.error.message).toMatch(/already registered/i)
    })
})
