const request = require('supertest')
const { S3Client } = require('@aws-sdk/client-s3')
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

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])

/**
 * Builds a photo URL in the user's storage folder.
 * @param userId - Owner id.
 * @param name - File name.
 * @returns The URL.
 */
function photo(userId, name) {
    return photoUrlFor(userId).replace('test-photo.jpg', name)
}

describe('profile image routes', () => {
    let s3Send
    let savedBlobToken

    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        savedBlobToken = process.env.BLOB_READ_WRITE_TOKEN
        delete process.env.BLOB_READ_WRITE_TOKEN
        s3Send = jest.spyOn(S3Client.prototype, 'send').mockResolvedValue({})
    })

    afterEach(() => {
        s3Send.mockRestore()
        if (savedBlobToken !== undefined) process.env.BLOB_READ_WRITE_TOKEN = savedBlobToken
    })

    test('requires a signed-in user', async () => {
        await request(app).post('/images/addImages').send({ images: [] }).expect(401)
    })

    describe('POST /images/presignUpload', () => {
        test('returns a signed URL for a key in the user folder', async () => {
            // Arrange
            const user = await registerAndLogin(app)

            // Act
            const res = await request(app)
                .post('/images/presignUpload')
                .set(authHeader(user.accessToken))
                .send({ contentType: 'image/jpeg' })
                .expect(200)

            // Assert
            expect(res.body.key).toMatch(new RegExp(`^profiles/${user.id}/.+\\.jpg$`))
            expect(res.body.uploadUrl).toContain('X-Amz-Signature=')
            expect(res.body.imageUrl).toContain(res.body.key)
        })

        test.each([
            [{}, 'contentType is required'],
            [{ contentType: 'image/gif' }, undefined],
        ])('rejects %p with 400', async (body, message) => {
            const user = await registerAndLogin(app)
            const res = await request(app)
                .post('/images/presignUpload')
                .set(authHeader(user.accessToken))
                .send(body)
                .expect(400)
            if (message) expect(res.body.error.message).toBe(message)
        })
    })

    describe('POST /images/upload', () => {
        test('stores a JPEG in S3 under the user folder', async () => {
            // Arrange
            const user = await registerAndLogin(app)

            // Act
            const res = await request(app)
                .post('/images/upload')
                .set(authHeader(user.accessToken))
                .attach('file', JPEG_BYTES, { filename: 'me.jpg', contentType: 'image/jpeg' })
                .expect(200)

            // Assert
            expect(res.body.key).toMatch(new RegExp(`^profiles/${user.id}/`))
            const command = s3Send.mock.calls[0][0]
            expect(command.input).toMatchObject({ Key: res.body.key, ContentType: 'image/jpeg' })
        })

        test('rejects a missing file and unsupported types with 400', async () => {
            const user = await registerAndLogin(app)

            await request(app)
                .post('/images/upload')
                .set(authHeader(user.accessToken))
                .expect(400)
            await request(app)
                .post('/images/upload')
                .set(authHeader(user.accessToken))
                .attach('file', Buffer.from('hi'), { filename: 'a.txt', contentType: 'text/plain' })
                .expect(400)
            expect(s3Send).not.toHaveBeenCalled()
        })

        test('rejects files over 5MB with 413', async () => {
            const user = await registerAndLogin(app)

            const res = await request(app)
                .post('/images/upload')
                .set(authHeader(user.accessToken))
                .attach('file', Buffer.alloc(5 * 1024 * 1024 + 1), {
                    filename: 'big.jpg',
                    contentType: 'image/jpeg',
                })
                .expect(413)

            expect(res.body.error.message).toBe('Image must be 5MB or smaller')
        })
    })

    describe('POST /images/addImages', () => {
        test('appends photos after the existing ones', async () => {
            // Arrange
            const user = await registerAndLogin(app)
            await Image.create({ owner: user.id, image: photo(user.id, 'a.jpg'), order: 0 })

            // Act
            await request(app)
                .post('/images/addImages')
                .set(authHeader(user.accessToken))
                .send({ images: [photo(user.id, 'b.jpg'), photo(user.id, 'c.jpg')] })
                .expect(200)

            // Assert
            const saved = await Image.find({ owner: user.id }).sort({ order: 1 }).lean()
            expect(saved.map((img) => [img.image.split('/').pop(), img.order])).toEqual([
                ['a.jpg', 0],
                ['b.jpg', 1],
                ['c.jpg', 2],
            ])
        })

        test.each([
            ['an empty list', []],
            ['a data URL', ['data:image/jpeg;base64,AAAA']],
            ['a foreign URL', ['https://evil.example.com/x.jpg']],
        ])('rejects %s with 400 and saves nothing', async (_label, images) => {
            const user = await registerAndLogin(app)

            await request(app)
                .post('/images/addImages')
                .set(authHeader(user.accessToken))
                .send({ images })
                .expect(400)

            expect(await Image.countDocuments({ owner: user.id })).toBe(0)
        })

        test('rejects going over the photo limit', async () => {
            const user = await registerAndLogin(app)
            const images = ['a', 'b', 'c', 'd'].map((n) => photo(user.id, `${n}.jpg`))

            const res = await request(app)
                .post('/images/addImages')
                .set(authHeader(user.accessToken))
                .send({ images })
                .expect(400)

            expect(res.body.error.message).toMatch(/at most 3/)
        })
    })

    describe('POST /images/deleteImage', () => {
        test('deletes the photo from storage and the profile', async () => {
            // Arrange
            const user = await registerAndLogin(app)
            const keep = photo(user.id, 'keep.jpg')
            const drop = photo(user.id, 'drop.jpg')
            await Image.create([
                { owner: user.id, image: keep, order: 0 },
                { owner: user.id, image: drop, order: 1 },
            ])

            // Act
            await request(app)
                .post('/images/deleteImage')
                .set(authHeader(user.accessToken))
                .send({ imageUrl: drop })
                .expect(200)

            // Assert
            const remaining = await Image.find({ owner: user.id }).lean()
            expect(remaining.map((img) => img.image)).toEqual([keep])
            expect(s3Send.mock.calls[0][0].input.Key).toBe(`profiles/${user.id}/drop.jpg`)
        })

        test('keeps the last photo', async () => {
            const user = await registerAndLogin(app)
            const only = photo(user.id, 'only.jpg')
            await Image.create({ owner: user.id, image: only, order: 0 })

            await request(app)
                .post('/images/deleteImage')
                .set(authHeader(user.accessToken))
                .send({ imageUrl: only })
                .expect(400)

            expect(s3Send).not.toHaveBeenCalled()
        })

        test("refuses to delete another user's photo", async () => {
            const owner = await registerAndLogin(app)
            const attacker = await registerAndLogin(app)

            await request(app)
                .post('/images/deleteImage')
                .set(authHeader(attacker.accessToken))
                .send({ imageUrl: photo(owner.id, 'a.jpg') })
                .expect(403)

            expect(s3Send).not.toHaveBeenCalled()
        })

        test('validates the URL', async () => {
            const user = await registerAndLogin(app)

            await request(app)
                .post('/images/deleteImage')
                .set(authHeader(user.accessToken))
                .send({})
                .expect(400)
            await request(app)
                .post('/images/deleteImage')
                .set(authHeader(user.accessToken))
                .send({ imageUrl: 'https://evil.example.com/profiles/x.jpg' })
                .expect(400)
        })
    })

    test('bulk delete is disabled', async () => {
        const user = await registerAndLogin(app)
        await request(app)
            .post('/images/deleteImages')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(400)
    })
})
