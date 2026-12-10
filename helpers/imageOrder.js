const Image = require('../models/imageModels')

function sortImagesByOrder(images) {
    return [...(images || [])].sort((a, b) => {
        const orderA = Number.isFinite(a?.order) ? a.order : Number.MAX_SAFE_INTEGER
        const orderB = Number.isFinite(b?.order) ? b.order : Number.MAX_SAFE_INTEGER
        if (orderA !== orderB) return orderA - orderB
        return String(a?._id || '').localeCompare(String(b?._id || ''))
    })
}

async function nextImageOrder(ownerId) {
    const last = await Image.findOne({ owner: ownerId }).sort({ order: -1, _id: -1 }).select('order')
    if (!last || !Number.isFinite(last.order)) return 0
    return last.order + 1
}

async function findOwnerImagesSorted(ownerId) {
    const images = await Image.find({ owner: ownerId }).sort({ order: 1, _id: 1 })
    return images
}

module.exports = {
    findOwnerImagesSorted,
    nextImageOrder,
    sortImagesByOrder,
}
