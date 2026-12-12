/**
 * @fileoverview Profile photo routes: presigned and direct uploads, adding, reordering and deleting photos.
 */

const express = require('express');
const multer = require('multer');
const router = express.Router();
const createError = require('http-errors')
var Image = require('../models/imageModels');
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')
const { reorderImagesSchema } = require('../helpers/validationSchema')
const {
    findOwnerImagesSorted,
    nextImageOrder,
} = require('../helpers/imageOrder')
const {
    MAX_PROFILE_PHOTOS,
    MIN_PROFILE_PHOTOS,
    assertPhotoCount,
} = require('../helpers/profileLimits')
const {
    ALLOWED_CONTENT_TYPES,
    createPresignedUpload,
    deleteImageByUrl,
    extractKeyFromUrl,
    isAllowedImageUrl,
    isOwnedImageKey,
    uploadProfileImageBuffer,
    validateContentType,
} = require('../helpers/storage')

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024,
        files: 1,
    },
    fileFilter(_req, file, cb) {
        if (!ALLOWED_CONTENT_TYPES.has(file.mimetype)) {
            const error = new Error('Unsupported image content type')
            error.status = 400
            return cb(error)
        }
        cb(null, true)
    },
})

/**
 * Runs multer for one file field and maps its errors to 400/413 with a readable message.
 * @param fieldName - Multipart field holding the file.
 * @returns Express middleware.
 */
function multerSingle(fieldName) {
    return (req, res, next) => {
        upload.single(fieldName)(req, res, (err) => {
            if (!err) {
                return next()
            }
            err.status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
            if (err.code === 'LIMIT_FILE_SIZE') {
                err.message = 'Image must be 5MB or smaller'
            }
            return next(err)
        })
    }
}

router.post('/presignUpload', asyncHandler(async (req, res) => {
    const { contentType } = req.body

    if (!contentType) {
        const error = new Error('contentType is required')
        error.status = 400
        throw error
    }

    const uploadResult = await createPresignedUpload({
        userId: req.user._id.toString(),
        contentType,
    })

    res.send(uploadResult)
}));

/**
 * Multipart upload that stores the image server-side (Vercel Blob when configured).
 * Avoids browser → S3 CORS. Field name: `file`.
 */
router.post('/upload', multerSingle('file'), asyncHandler(async (req, res) => {
    if (!req.file) {
        const error = new Error('file is required')
        error.status = 400
        throw error
    }

    const contentType = req.file.mimetype
    validateContentType(contentType)

    const result = await uploadProfileImageBuffer({
        userId: req.user._id.toString(),
        buffer: req.file.buffer,
        contentType,
    })

    res.send({
        imageUrl: result.imageUrl,
        key: result.key,
    })
}));

router.post('/addImages', asyncHandler(async (req, res) => {
    const images = req.body.images

    if (!Array.isArray(images) || images.length === 0) {
        const error = new Error('images must be a non-empty array')
        error.status = 400
        throw error
    }

    const existingCount = await Image.countDocuments({ owner: req.user._id })
    assertPhotoCount(existingCount + images.length)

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

router.post('/deleteImage', asyncHandler(async (req, res) => {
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

    const existingCount = await Image.countDocuments({ owner: req.user._id })
    if (existingCount <= MIN_PROFILE_PHOTOS) {
        throw createError.BadRequest(
            `Keep at least ${MIN_PROFILE_PHOTOS} profile photo`
        )
    }

    await deleteImageByUrl(imageUrl)
    await Image.deleteOne({ owner: req.user._id, image: imageUrl })

    res.send({ success: true })
}));

router.post('/deleteImages', asyncHandler(async () => {
    throw createError.BadRequest(
        `Profiles must keep ${MIN_PROFILE_PHOTOS}–${MAX_PROFILE_PHOTOS} photos; use DELETE for individual removals`
    )
}));

module.exports = router;
