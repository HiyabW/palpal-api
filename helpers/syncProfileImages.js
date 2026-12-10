const createError = require('http-errors')
const Image = require('../models/imageModels')
const { findOwnerImagesSorted } = require('./imageOrder')
const {
    deleteObject,
    extractKeyFromUrl,
    isAllowedImageUrl,
    isOwnedImageKey,
} = require('./storage')

/**
 * Load profile images for a user in display order (`order`, then `_id`).
 */
async function listProfileImages(userId) {
    return findOwnerImagesSorted(userId)
}

/**
 * Sync the user's profile images to exactly the desired URL list (order = display order).
 * Callers pass `[]` to clear all tracked images.
 *
 * @param {string|import('mongoose').Types.ObjectId} userId
 * @param {string[]} desiredUrls
 */
async function syncProfileImages(userId, desiredUrls) {
    if (!Array.isArray(desiredUrls)) {
        throw createError.BadRequest('images must be an array')
    }

    const seen = new Set()
    const normalized = []

    for (const imageUrl of desiredUrls) {
        if (typeof imageUrl !== 'string' || imageUrl.startsWith('data:')) {
            throw createError.BadRequest('Images must be uploaded to object storage before saving')
        }

        if (!isAllowedImageUrl(imageUrl)) {
            throw createError.BadRequest('Image URL is not from the configured object storage bucket')
        }

        const key = extractKeyFromUrl(imageUrl)
        if (!key || !isOwnedImageKey(userId, key)) {
            throw createError.Forbidden('You can only use your own profile images')
        }

        if (seen.has(imageUrl)) {
            throw createError.BadRequest('images must not contain duplicate URLs')
        }
        seen.add(imageUrl)
        normalized.push(imageUrl)
    }

    const existing = await Image.find({ owner: userId })
    const existingByUrl = new Map(existing.map((doc) => [doc.image, doc]))
    const desiredSet = new Set(normalized)

    for (const doc of existing) {
        if (desiredSet.has(doc.image)) continue

        const key = extractKeyFromUrl(doc.image)
        if (key) {
            try {
                await deleteObject(key)
            } catch (err) {
                console.error(JSON.stringify({
                    message: 'Failed to delete profile image from S3',
                    key,
                    userId: String(userId),
                    error: err?.message,
                }))
            }
        }
        await Image.deleteOne({ _id: doc._id })
        existingByUrl.delete(doc.image)
    }

    for (let order = 0; order < normalized.length; order += 1) {
        const imageUrl = normalized[order]
        const existingDoc = existingByUrl.get(imageUrl)

        if (existingDoc) {
            if (existingDoc.order !== order) {
                existingDoc.order = order
                await existingDoc.save()
            }
        } else {
            const created = await Image.create({
                owner: userId,
                image: imageUrl,
                order,
            })
            existingByUrl.set(imageUrl, created)
        }
    }

    return listProfileImages(userId)
}

module.exports = {
    listProfileImages,
    syncProfileImages,
}
