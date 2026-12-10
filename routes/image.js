const express = require('express');
const router = express.Router();
const createError = require('http-errors')
var Image = require('../models/imageModels');
var User = require('../models/userModels')
const asyncHandler = require('../helpers/asyncHandler')
const {
    createPresignedUpload,
    deleteObject,
    extractKeyFromUrl,
    isAllowedImageUrl,
    isOwnedImageKey,
    validateContentType,
} = require('../helpers/storage')


router.post('/presignUpload', asyncHandler(async (req, res, next) => {
    const { contentType } = req.body

    if (!contentType) {
        throw createError.BadRequest('contentType is required')
    }

    const upload = await createPresignedUpload({
        userId: req.user._id.toString(),
        contentType,
    })

    res.send(upload)
}));

router.post('/addImages', asyncHandler(async (req, res, next) => {
    const images = req.body.images

    if (!Array.isArray(images) || images.length === 0) {
        throw createError.BadRequest('images must be a non-empty array')
    }

    for (let i = 0; i < images.length; ++i) {
        const imageUrl = images[i]

        if (typeof imageUrl !== 'string' || imageUrl.startsWith('data:')) {
            throw createError.BadRequest('Images must be uploaded to object storage before saving')
        }

        if (!isAllowedImageUrl(imageUrl)) {
            throw createError.BadRequest('Image URL is not from the configured object storage bucket')
        }

        const image = new Image({ owner: req.user._id, image: imageUrl })
        await image.save()
    }

    res.send({ success: true })
}));

router.post('/deleteImage', asyncHandler(async (req, res, next) => {
    const { imageUrl } = req.body
    const userId = req.user._id.toString()

    if (!imageUrl || typeof imageUrl !== 'string') {
        throw createError.BadRequest('imageUrl is required')
    }

    if (!isAllowedImageUrl(imageUrl)) {
        throw createError.BadRequest('Image URL is not from the configured object storage bucket')
    }

    const key = extractKeyFromUrl(imageUrl)
    if (!key || !isOwnedImageKey(userId, key)) {
        throw createError.Forbidden('You can only delete your own profile images')
    }

    await deleteObject(key)
    await Image.deleteOne({ owner: req.user._id, image: imageUrl })

    res.send({ success: true })
}));

router.post('/deleteImages', asyncHandler(async (req, res, next) => {
    const user = await User.findOne({ _id: req.user._id })
    if (!user) throw createError.NotFound('User not found')

    const existingImages = await Image.find({ owner: user._id })

    await Promise.all(existingImages.map(async (imageDoc) => {
        const key = extractKeyFromUrl(imageDoc.image)
        if (!key) return

        try {
            await deleteObject(key)
        } catch (err) {
            req.log.error({ err, key }, 'failed to delete stored image')
        }
    }))

    const deletedImagesResult = await Image.deleteMany({ owner: user._id })
    req.log.info({ deletedCount: deletedImagesResult.deletedCount }, 'deleted profile images')

    res.send({ success: true })
}));

module.exports = router;
