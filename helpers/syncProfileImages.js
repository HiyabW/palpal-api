const createError = require('http-errors')
const Image = require('../models/imageModels')
const {
    deleteObject,
    extractKeyFromUrl,
    isAllowedImageUrl,
    isOwnedImageKey,
} = require('./storage')

function imageSort() {
    return { position: 1, _id: 1 }
}

/**
 * Load profile images for a user in display order.
 * Legacy docs without position sort by _id ascending.
 */
async function listProfileImages(userId) {
    return Image.find({ owner: userId }).sort(imageSort())
}

/**
 * Sync the user's profile images to exactly the desired URL list (order = position).
 * Omitting this function call leaves images unchanged; callers pass `[]` to clear all.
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
            const error = createError.Forbidden('You can only use your own profile images')
            throw error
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

    for (let position = 0; position < normalized.length; position += 1) {
        const imageUrl = normalized[position]
        const existingDoc = existingByUrl.get(imageUrl)

        if (existingDoc) {
            if (existingDoc.position !== position) {
                existingDoc.position = position
                await existingDoc.save()
            }
        } else {
            const created = await Image.create({
                owner: userId,
                image: imageUrl,
                position,
            })
            existingByUrl.set(imageUrl, created)
        }
    }

    return listProfileImages(userId)
}

module.exports = {
    imageSort,
    listProfileImages,
    syncProfileImages,
}
