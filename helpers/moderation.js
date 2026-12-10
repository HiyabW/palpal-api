const { ObjectId } = require('mongodb')
const Block = require('../models/blockModels')

async function getBlockedUserIds(blockerId) {
    const blocks = await Block.find(
        { blockerId, blockedUserId: { $ne: null } },
        { blockedUserId: 1 }
    ).lean()
    return blocks.map((block) => String(block.blockedUserId))
}

async function getBlockedListingIds(blockerId) {
    const blocks = await Block.find(
        { blockerId, blockedListingId: { $ne: null } },
        { blockedListingId: 1 }
    ).lean()
    return blocks.map((block) => String(block.blockedListingId))
}

async function getBlockedUserObjectIds(blockerId) {
    const ids = await getBlockedUserIds(blockerId)
    return ids.map((id) => ObjectId.createFromHexString(id))
}

async function areUsersBlocked(userA, userB) {
    const a = String(userA)
    const b = String(userB)
    if (a === b) return false
    const hit = await Block.findOne({
        $or: [
            { blockerId: a, blockedUserId: b },
            { blockerId: b, blockedUserId: a },
        ],
    }).lean()
    return Boolean(hit)
}

module.exports = {
    areUsersBlocked,
    getBlockedListingIds,
    getBlockedUserIds,
    getBlockedUserObjectIds,
}
