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
})
