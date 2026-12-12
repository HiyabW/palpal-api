/**
 * @fileoverview Feed routes: the ranked roommate feed and a single candidate's public profile.
 */

const express = require('express');
const router = express.Router();
const createError = require('http-errors')
const { ObjectId } = require('mongodb')
const User = require('../models/userModels')
const asyncHandler = require('../helpers/asyncHandler')
const { buildFeedPipeline, formatFeedResponse } = require('../helpers/feedScoring')
const { getCachedFeed, setCachedFeed } = require('../helpers/redis')
const {
    areUsersBlocked,
    getBlockedUserObjectIds,
} = require('../helpers/moderation')
const { getLikedMeIds, getSwipedIds } = require('../helpers/feedSignals')
const validate = require('../helpers/validate')
const { feedPageSchema } = require('../helpers/validationSchema')
const { listProfileImages } = require('../helpers/syncProfileImages')
const { publicSocialConnections } = require('../helpers/socialOAuth')
const { hideBrokenIntegrations } = require('../helpers/integrationVisibility')

router.post('/getUser', asyncHandler(async (req, res) => {
    const lookupId = req.body.id || req.user._id
    if (
        lookupId &&
        String(lookupId) !== String(req.user._id) &&
        (await areUsersBlocked(req.user._id, lookupId))
    ) {
        throw createError.NotFound('User not found')
    }

    const user = await User.findOne({ _id: lookupId }).select('-password')
    if (!user) throw createError.NotFound('User not found')
    const images = await listProfileImages(user._id)
    const payload = user.toObject()
    delete payload.instagramBioChallenge
    if (String(user._id) !== String(req.user._id)) {
        delete payload.bioGenerated
        hideBrokenIntegrations(payload)
    }
    payload.socialConnections = publicSocialConnections(user)

    res.send({ user: payload, images })
}))

router.post('/', validate(feedPageSchema), asyncHandler(async (req, res) => {
    const userId = String(req.user._id)
    const exclude = req.body?.exclude || []
    const isFirstPage = exclude.length === 0
    // Pull to refresh sends `refresh` to skip the cached copy; the fresh page still repopulates it.
    const cached = isFirstPage && !req.body?.refresh ? await getCachedFeed(userId) : null

    if (cached) {
        return res.send(cached)
    }

    if (isFirstPage) console.log(`[redis] feed cache MISS userId=${userId}`)

    const currUser = await User.findOne({ _id: req.user._id })
    const [blockedIds, swipedIds, likedMeIds] = await Promise.all([
        getBlockedUserObjectIds(req.user._id),
        getSwipedIds(req.user._id),
        getLikedMeIds(req.user._id),
    ])
    const excludedIds = [
        ...blockedIds,
        ...swipedIds,
        ...exclude.map((id) => ObjectId.createFromHexString(id)),
    ]
    const pipeline = buildFeedPipeline(currUser, new Date(), excludedIds, { likedMeIds })
    const candidates = await User.aggregate(pipeline)
    const payload = formatFeedResponse(candidates)

    if (isFirstPage) await setCachedFeed(userId, payload)

    res.send(payload)
}))

module.exports = router;
