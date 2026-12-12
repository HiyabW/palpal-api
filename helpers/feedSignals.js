/**
 * @fileoverview Per-viewer signals the feed ranking needs from other collections, fetched once
 * per feed build instead of per candidate.
 */

const { ObjectId } = require('mongodb')
const Match = require('../models/matchModels')

/**
 * Most recent likers kept for the "liked you" bonus; bounds the `$in` list for popular users.
 */
const LIKED_ME_LIMIT = 500

/**
 * Ids of people who liked the viewer, newest first.
 * @param userId - Viewer's id.
 * @returns Their user ids.
 */
async function getLikedMeIds(userId) {
    const likes = await Match.find(
        { to: new ObjectId(String(userId)), type: 'user', isAMatch: true },
        { from: 1 }
    )
        .sort({ _id: -1 })
        .limit(LIKED_ME_LIMIT)
        .lean()
    return likes.map((like) => like.from)
}

module.exports = { getLikedMeIds }
