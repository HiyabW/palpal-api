/**
 * @fileoverview Keeps a user's profile image documents in sync with the ordered URL list they save.
 */

const createError = require('http-errors')
const Image = require('../models/imageModels')
const { findOwnerImagesSorted } = require('./imageOrder')
const { assertPhotoCount } = require('./profileLimits')
const {
    deleteImageByUrl,
    extractKeyFromUrl,
    isAllowedImageUrl,
    isOwnedImageKey,
} = require('./storage')

/**
 * Loads a user's profile images in display order (`order`, then `_id`).
 * @param {string|import('mongoose').Types.ObjectId} userId - Owner user id.
 * @returns {Promise<import('mongoose').Document[]>} The image documents.
 */
async function listProfileImages(userId) {
    return findOwnerImagesSorted(userId)
}

/**
 * Makes the user's profile images exactly match the desired URL list, in that display order.
 * Removed images are deleted from storage (best-effort) and the database. Profiles keep 1-3 photos.
 * @param {string|import('mongoose').Types.ObjectId} userId - Owner user id.
 * @param {string[]} desiredUrls - Uploaded image URLs in display order.
 * @returns {Promise<import('mongoose').Document[]>} The resulting image documents.
 * @throws {import('http-errors').HttpError} 400/403 for invalid, foreign or duplicate URLs.
 */
async function syncProfileImages(userId, desiredUrls) {
    if (!Array.isArray(desiredUrls)) {
        throw createError.BadRequest('images must be an array')
    }
    assertPhotoCount(desiredUrls.length)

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

        try {
            await deleteImageByUrl(doc.image)
        } catch (err) {
            console.error(JSON.stringify({
                message: 'Failed to delete profile image from storage',
                imageUrl: doc.image,
                userId: String(userId),
                error: err?.message,
            }))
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
