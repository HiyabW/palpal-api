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

    res.setHeader("Access-Control-Allow-Origin", '*')
    res.setHeader("Access-Control-Allow-Methods", 'GET, POST')
    res.setHeader("Access-Control-Allow-Headers", 'Content-Type,Authorization,timeout')
    res.send(upload)
}));

router.post('/addImages', asyncHandler(async (req, res, next) => {
    const images = req.body.images

    if (!Array.isArray(images) || images.length === 0) {
        const error = new Error('images must be a non-empty array')
        error.status = 400
        throw error
    }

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

        const image = new Image({ owner: req.user._id, image: imageUrl })
        await image.save()
    }

    res.setHeader("Access-Control-Allow-Origin", '*')
    res.setHeader("Access-Control-Allow-Methods", 'GET, POST')
    res.setHeader("Access-Control-Allow-Headers", 'Content-Type,Authorization,timeout')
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

    res.setHeader("Access-Control-Allow-Origin", '*')
    res.setHeader("Access-Control-Allow-Methods", 'GET, POST')
    res.setHeader("Access-Control-Allow-Headers", 'Content-Type,Authorization,timeout')
    res.send({ success: true })
}));

module.exports = router;
