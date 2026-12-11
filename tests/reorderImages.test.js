const request = require('supertest')
const { app } = require('../app')
const Image = require('../models/imageModels')
const {
    authHeader,
    clearDb,
    photoUrlFor,
    registerAndLogin,
    startTestDb,
    stopTestDb,
} = require('./helpers')

describe('KAN-69 reorder profile images', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('reorder by ids persists order for getUser without deleting S3 objects', async () => {
        const user = await registerAndLogin(app)
        const urlA = photoUrlFor(user.id).replace('test-photo.jpg', 'a.jpg')
        const urlB = photoUrlFor(user.id).replace('test-photo.jpg', 'b.jpg')
        const urlC = photoUrlFor(user.id).replace('test-photo.jpg', 'c.jpg')

        const a = await Image.create({ owner: user.id, image: urlA, order: 0 })
        const b = await Image.create({ owner: user.id, image: urlB, order: 1 })
        const c = await Image.create({ owner: user.id, image: urlC, order: 2 })

        const reorder = await request(app)
            .post('/images/reorder')
            .set(authHeader(user.accessToken))
            .send({ imageIds: [String(c._id), String(a._id), String(b._id)] })
            .expect(200)

        expect(reorder.body.success).toBe(true)
        expect(reorder.body.images.map((img) => img.image)).toEqual([urlC, urlA, urlB])
        expect(reorder.body.images.map((img) => img.order)).toEqual([0, 1, 2])

        const getUser = await request(app)
            .post('/feed/getUser')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(200)

        expect(getUser.body.images.map((img) => img.image)).toEqual([urlC, urlA, urlB])
        expect(await Image.countDocuments({ owner: user.id })).toBe(3)
    })

    test('rejects partial reorder lists', async () => {
        const user = await registerAndLogin(app)
        const urlA = photoUrlFor(user.id).replace('test-photo.jpg', 'a.jpg')
        const urlB = photoUrlFor(user.id).replace('test-photo.jpg', 'b.jpg')
        const a = await Image.create({ owner: user.id, image: urlA, order: 0 })
        await Image.create({ owner: user.id, image: urlB, order: 1 })

        await request(app)
            .post('/images/reorder')
            .set(authHeader(user.accessToken))
            .send({ imageIds: [String(a._id)] })
            .expect(400)
    })

    test('addImages rejects going over 3 photos', async () => {
        const user = await registerAndLogin(app)
        const urls = ['a', 'b', 'c'].map((name) =>
            photoUrlFor(user.id).replace('test-photo.jpg', `${name}.jpg`)
        )
        await Image.create(
            urls.map((image, order) => ({ owner: user.id, image, order }))
        )

        const extra = photoUrlFor(user.id).replace('test-photo.jpg', 'd.jpg')
        const res = await request(app)
            .post('/images/addImages')
            .set(authHeader(user.accessToken))
            .send({ images: [extra] })
            .expect(400)

        expect(res.body.error.message).toMatch(/3|at most|max|photo/i)
        expect(await Image.countDocuments({ owner: user.id })).toBe(3)
    })

    test('deleteImage rejects removing the last photo', async () => {
        const user = await registerAndLogin(app)
        const url = photoUrlFor(user.id)
        await Image.create({ owner: user.id, image: url, order: 0 })

        const res = await request(app)
            .post('/images/deleteImage')
            .set(authHeader(user.accessToken))
            .send({ imageUrl: url })
            .expect(400)

        expect(res.body.error.message).toMatch(/at least|1|photo/i)
        expect(await Image.countDocuments({ owner: user.id })).toBe(1)
    })
})
