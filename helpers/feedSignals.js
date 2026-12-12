/**
 * @fileoverview Per-viewer data the feed needs from other collections (likes received, swipes
 * made), fetched once per feed build instead of per candidate.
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

/**
 * Ids of everyone the viewer already swiped on, in one indexed query, so the feed can drop them
 * inside `$geoNear` instead of looking up each candidate.
 * @param userId - Viewer's id.
 * @returns Their user ids.
 */
async function getSwipedIds(userId) {
    return Match.distinct('to', { from: new ObjectId(String(userId)) })
}

module.exports = { getLikedMeIds, getSwipedIds }
