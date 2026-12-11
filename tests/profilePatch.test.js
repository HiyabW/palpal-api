jest.mock('../helpers/storage', () => {
    const actual = jest.requireActual('../helpers/storage')
    return {
        ...actual,
        deleteObject: jest.fn(async () => undefined),
        deleteImageByUrl: jest.fn(async () => undefined),
    }
})

const request = require('supertest')
const { app } = require('../app')
const User = require('../models/userModels')
const Image = require('../models/imageModels')
const { buildPublicUrl, deleteImageByUrl, deleteObject } = require('../helpers/storage')
const {
    authHeader,
    clearDb,
    photoUrlFor,
    registerAndLogin,
    slimSurvey,
    startTestDb,
    stopTestDb,
} = require('./helpers')

function photoUrl(userId, name) {
    return buildPublicUrl(`profiles/${userId}/${name}`)
}

describe('PATCH /auth/profile', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        deleteObject.mockClear()
        deleteImageByUrl.mockClear()
    })

    test('updates text without touching images when images omitted', async () => {
        const user = await registerAndLogin(app)
        const existingUrl = photoUrlFor(user.id)
        await Image.create({ owner: user.id, image: existingUrl, order: 0 })

        const res = await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({
                bio: 'Hello from PATCH',
            })
            .expect(200)

        expect(res.body.isOnboarded).toBe(false)
        expect(res.body.user.bio).toBe('Hello from PATCH')
        expect(res.body.images).toHaveLength(1)
        expect(res.body.images[0].image).toBe(existingUrl)
        expect(deleteObject).not.toHaveBeenCalled()
        expect(await Image.countDocuments({ owner: user.id })).toBe(1)
    })

    test('desired-set sync adds, reorders, and deletes S3 objects', async () => {
        const user = await registerAndLogin(app)
        const keep = photoUrl(user.id, 'keep.jpg')
        const remove = photoUrl(user.id, 'remove.jpg')
        const added = photoUrl(user.id, 'added.jpg')

        await Image.create([
            { owner: user.id, image: remove, order: 0 },
            { owner: user.id, image: keep, order: 1 },
        ])

        const res = await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ images: [added, keep] })
            .expect(200)

        expect(res.body.images.map((img) => img.image)).toEqual([added, keep])
        expect(res.body.images.map((img) => img.order)).toEqual([0, 1])
        expect(deleteImageByUrl).toHaveBeenCalledTimes(1)
        expect(deleteImageByUrl).toHaveBeenCalledWith(remove)

        const docs = await Image.find({ owner: user.id }).sort({ order: 1 })
        expect(docs.map((doc) => doc.image)).toEqual([added, keep])
    })

    test('images: [] is rejected; profiles must keep 1–3 photos', async () => {
        const user = await registerAndLogin(app)
        const one = photoUrl(user.id, 'one.jpg')
        const two = photoUrl(user.id, 'two.jpg')
        await Image.create([
            { owner: user.id, image: one, order: 0 },
            { owner: user.id, image: two, order: 1 },
        ])

        const res = await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ images: [] })
            .expect(400)

        expect(res.body.error.message).toMatch(/1|photo|at least|min/i)
        expect(await Image.countDocuments({ owner: user.id })).toBe(2)
        expect(deleteImageByUrl).not.toHaveBeenCalled()
    })

    test('rejects more than 3 profile photos', async () => {
        const user = await registerAndLogin(app)
        const urls = ['a', 'b', 'c', 'd'].map((name) => photoUrl(user.id, `${name}.jpg`))

        const res = await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ images: urls })
            .expect(400)

        expect(res.body.error.message).toMatch(/3|max|at most|photo/i)
        expect(await Image.countDocuments({ owner: user.id })).toBe(0)
    })

    test('rejects foreign or non-bucket image URLs', async () => {
        const user = await registerAndLogin(app)
        const other = await registerAndLogin(app, { email: 'other@test.com' })
        const foreign = photoUrl(other.id, 'stolen.jpg')

        await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ images: [foreign] })
            .expect(403)

        await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ images: ['https://evil.example/photo.jpg'] })
            .expect(400)
    })

    test('rejects empty body and username conflicts', async () => {
        const user = await registerAndLogin(app)
        await registerAndLogin(app, { email: 'taken@test.com' })
        await User.updateOne({ email: 'taken@test.com' }, { $set: { username: 'taken_name' } })

        await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(400)

        await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ username: 'taken_name' })
            .expect(409)
    })

    test('survey still updates via shared helper without image side effects', async () => {
        const user = await registerAndLogin(app)
        const existingUrl = photoUrlFor(user.id)
        await Image.create({ owner: user.id, image: existingUrl, order: 0 })

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({
                ...slimSurvey,
                username: 'survey_still_works',
                bio: 'from survey',
            })
            .expect(200)

        const dbUser = await User.findById(user.id)
        expect(dbUser.username).toBe('survey_still_works')
        expect(dbUser.bio).toBe('from survey')
        expect(dbUser.isOnboarded).toBe(true)
        expect(await Image.countDocuments({ owner: user.id })).toBe(1)
        expect(deleteImageByUrl).not.toHaveBeenCalled()
    })

    test('verified feed filter persists and does not mark the account verified', async () => {
        const user = await registerAndLogin(app)

        await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ verifiedOnly: true })
            .expect(200)

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.verifiedOnly).toBe(true)
        expect(me.body.user.isVerified).toBe(false)

        const dbUser = await User.findById(user.id)
        expect(dbUser.verifiedOnly).toBe(true)
        expect(dbUser.isVerified).toBe(false)
    })
})
