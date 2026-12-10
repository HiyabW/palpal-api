const express = require('express');
const router = express.Router();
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
        const error = new Error('contentType is required')
        error.status = 400
        throw error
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
        const error = new Error('images must be a non-empty array')
        error.status = 400
        throw error
    }

    const existing = await Image.find({ owner: req.user._id }).select('position')
    let nextPosition = existing.reduce((max, doc) => {
        const value = typeof doc.position === 'number' ? doc.position : -1
        return Math.max(max, value)
    }, -1) + 1

    for (let i = 0; i < images.length; ++i) {
        const imageUrl = images[i]

        if (typeof imageUrl !== 'string' || imageUrl.startsWith('data:')) {
            const error = new Error('Images must be uploaded to object storage before saving')
            error.status = 400
            throw error
        }

        if (!isAllowedImageUrl(imageUrl)) {
            const error = new Error('Image URL is not from the configured object storage bucket')
            error.status = 400
            throw error
        }

        const image = new Image({
            owner: req.user._id,
            image: imageUrl,
            position: nextPosition,
        })
        await image.save()
        nextPosition += 1
    }

    res.send({ success: true })
}));

router.post('/deleteImage', asyncHandler(async (req, res, next) => {
    const { imageUrl } = req.body
    const userId = req.user._id.toString()

    if (!imageUrl || typeof imageUrl !== 'string') {
        const error = new Error('imageUrl is required')
        error.status = 400
        throw error
    }

    if (!isAllowedImageUrl(imageUrl)) {
        const error = new Error('Image URL is not from the configured object storage bucket')
        error.status = 400
        throw error
    }

    const key = extractKeyFromUrl(imageUrl)
    if (!key || !isOwnedImageKey(userId, key)) {
        const error = new Error('You can only delete your own profile images')
        error.status = 403
        throw error
    }

    await deleteObject(key)
    await Image.deleteOne({ owner: req.user._id, image: imageUrl })

    res.send({ success: true })
}));

router.post('/deleteImages', asyncHandler(async (req, res, next) => {
    const user = await User.findOne({ _id: req.user._id })
    const existingImages = await Image.find({ owner: user._id })

    await Promise.all(existingImages.map(async (imageDoc) => {
        const key = extractKeyFromUrl(imageDoc.image)
        if (key) {
            await deleteObject(key)
        }
    }))

    const deletedImagesResult = await Image.deleteMany({ owner: user._id })
    console.log(deletedImagesResult)

    res.send({ success: true })
}));

module.exports = router;
