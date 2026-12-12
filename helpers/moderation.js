/**
 * @fileoverview Block lookups used to hide blocked users and listings.
 */

const { ObjectId } = require('mongodb')
const Block = require('../models/blockModels')

/**
 * Lists users the blocker has blocked.
 * @param blockerId - Blocking user id.
 * @returns Blocked user ids as strings.
 */
async function getBlockedUserIds(blockerId) {
    const blocks = await Block.find(
        { blockerId, blockedUserId: { $ne: null } },
        { blockedUserId: 1 }
    ).lean()
    return blocks.map((block) => String(block.blockedUserId))
}

/**
 * Lists listings the blocker has blocked.
 * @param blockerId - Blocking user id.
 * @returns Blocked listing ids as strings.
 */
async function getBlockedListingIds(blockerId) {
    const blocks = await Block.find(
        { blockerId, blockedListingId: { $ne: null } },
        { blockedListingId: 1 }
    ).lean()
    return blocks.map((block) => String(block.blockedListingId))
}

/**
 * Lists users the blocker has blocked, as ObjectIds for aggregation pipelines.
 * @param blockerId - Blocking user id.
 * @returns Blocked user ObjectIds.
 */
async function getBlockedUserObjectIds(blockerId) {
    const ids = await getBlockedUserIds(blockerId)
    return ids.map((id) => ObjectId.createFromHexString(id))
}

/**
 * Whether either user has blocked the other.
 * @param userA - First user id.
 * @param userB - Second user id.
 * @returns True when a block exists in either direction; false for the same user.
 */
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
