const express = require('express');
const router = express.Router();
const createError = require('http-errors')
var Image = require('../models/imageModels');
var User = require('../models/userModels')
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')
const { reorderImagesSchema } = require('../helpers/validationSchema')
const {
    findOwnerImagesSorted,
    nextImageOrder,
} = require('../helpers/imageOrder')
const {
    createPresignedUpload,
    deleteObject,
    extractKeyFromUrl,
    isAllowedImageUrl,
    isOwnedImageKey,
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

    let order = await nextImageOrder(req.user._id)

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

        const image = new Image({ owner: req.user._id, image: imageUrl, order })
        await image.save()
        order += 1
    }

    res.send({ success: true })
}));

router.post(
    '/reorder',
    validate(reorderImagesSchema),
    asyncHandler(async (req, res) => {
        const ownerId = req.user._id
        const existing = await findOwnerImagesSorted(ownerId)

        if (!existing.length) {
            throw createError.BadRequest('No profile images to reorder')
        }

        let orderedDocs
        if (req.body.imageIds) {
            const byId = new Map(existing.map((doc) => [String(doc._id), doc]))
            if (req.body.imageIds.length !== existing.length) {
                throw createError.BadRequest('imageIds must include every owned image exactly once')
            }
            const seen = new Set()
            orderedDocs = []
            for (const id of req.body.imageIds) {
                const key = String(id)
                if (seen.has(key) || !byId.has(key)) {
                    throw createError.BadRequest('imageIds must include every owned image exactly once')
                }
                seen.add(key)
                orderedDocs.push(byId.get(key))
            }
        } else {
            const byUrl = new Map(existing.map((doc) => [doc.image, doc]))
            if (req.body.images.length !== existing.length) {
                throw createError.BadRequest('images must include every owned image URL exactly once')
            }
            const seen = new Set()
            orderedDocs = []
            for (const url of req.body.images) {
                if (seen.has(url) || !byUrl.has(url)) {
                    throw createError.BadRequest('images must include every owned image URL exactly once')
                }
                seen.add(url)
                orderedDocs.push(byUrl.get(url))
            }
        }

        await Promise.all(
            orderedDocs.map((doc, index) =>
                Image.updateOne({ _id: doc._id, owner: ownerId }, { $set: { order: index } })
            )
        )

        const images = await findOwnerImagesSorted(ownerId)
        res.send({ success: true, images })
    })
)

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
