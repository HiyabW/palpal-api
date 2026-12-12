/**
 * @fileoverview Profile image ordering helpers.
 */

const Image = require('../models/imageModels')

/**
 * Sorts images by `order`, putting unordered images last and breaking ties by id.
 * @param images - Image documents or plain objects.
 * @returns A new sorted array.
 */
function sortImagesByOrder(images) {
    return [...(images || [])].sort((a, b) => {
        const orderA = Number.isFinite(a?.order) ? a.order : Number.MAX_SAFE_INTEGER
        const orderB = Number.isFinite(b?.order) ? b.order : Number.MAX_SAFE_INTEGER
        if (orderA !== orderB) return orderA - orderB
        return String(a?._id || '').localeCompare(String(b?._id || ''))
    })
}

/**
 * Computes the `order` for an owner's next uploaded image.
 * @param ownerId - Owner user id.
 * @returns One past the highest existing order, or 0.
 */
async function nextImageOrder(ownerId) {
    const last = await Image.findOne({ owner: ownerId }).sort({ order: -1, _id: -1 }).select('order')
    if (!last || !Number.isFinite(last.order)) return 0
    return last.order + 1
}

/**
 * Loads an owner's images in display order.
 * @param ownerId - Owner user id.
 * @returns The image documents.
 */
async function findOwnerImagesSorted(ownerId) {
    return Image.find({ owner: ownerId }).sort({ order: 1, _id: 1 })
}

module.exports = {
    findOwnerImagesSorted,
    nextImageOrder,
    sortImagesByOrder,
}
