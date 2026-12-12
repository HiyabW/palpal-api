jest.mock('../helpers/storage', () => ({
    ...jest.requireActual('../helpers/storage'),
    deleteImageByUrl: jest.fn().mockResolvedValue(undefined),
}))

const Image = require('../models/imageModels')
const User = require('../models/userModels')
const { deleteImageByUrl } = require('../helpers/storage')
const { deleteAccountData } = require('../helpers/deleteAccount')
const { clearDb, startTestDb, stopTestDb } = require('./helpers')

const BLOB_PHOTO = 'https://abc123.public.blob.vercel-storage.com/profiles/u/photo.jpg'

describe('deleteAccountData photo cleanup', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        deleteImageByUrl.mockClear()
    })

    test('deletes every stored photo by URL, including Vercel Blob ones', async () => {
        const user = await User.create({ email: 'gone@padpal.dev', password: 'testpass' })
        await Image.create({ owner: user._id, image: BLOB_PHOTO })

        await deleteAccountData(user._id)

        expect(deleteImageByUrl).toHaveBeenCalledWith(BLOB_PHOTO)
        expect(await Image.countDocuments({ owner: user._id })).toBe(0)
    })

    test('still removes the account when photo storage fails', async () => {
        deleteImageByUrl.mockRejectedValueOnce(new Error('storage down'))
        jest.spyOn(console, 'error').mockImplementation(() => {})
        const user = await User.create({ email: 'gone2@padpal.dev', password: 'testpass' })
        await Image.create({ owner: user._id, image: BLOB_PHOTO })

        const result = await deleteAccountData(user._id)

        expect(result.deletedCount).toBe(1)
        expect(await User.findById(user._id)).toBeNull()
        console.error.mockRestore()
    })
})
