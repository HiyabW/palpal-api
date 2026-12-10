const express = require('express');
const router = express.Router();
const User = require('../models/userModels')
const Image = require('../models/imageModels');
const asyncHandler = require('../helpers/asyncHandler')
const { buildFeedPipeline, formatFeedResponse } = require('../helpers/feedScoring')
const { getCachedFeed, setCachedFeed } = require('../helpers/redis')

router.post('/getUser', asyncHandler(async (req, res, next) => {
    const lookupId = req.body.id || req.user._id
    const user = await User.findOne({ _id: lookupId }).select('-password')
    let images = {}
    const currUserImages = await Image.find({ owner: user._id })
    images = [...currUserImages]

    res.send({ user, images })
}))

router.post('/', asyncHandler(async (req, res, next) => {
    const userId = String(req.user._id)
    const cached = await getCachedFeed(userId)

    if (cached) {
        return res.send(cached)
    }

    console.log(`[redis] feed cache MISS userId=${userId}`)

    const currUser = await User.findOne({ _id: req.user._id })
    const today = new Date()
    const pipeline = buildFeedPipeline(currUser, today)
    const candidates = await User.aggregate(pipeline)
    const payload = formatFeedResponse(candidates)

    await setCachedFeed(userId, payload)

    res.send(payload)
}))

module.exports = router;
