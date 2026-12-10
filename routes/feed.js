const express = require('express');
const router = express.Router();
const createError = require('http-errors')
const User = require('../models/userModels')
const Image = require('../models/imageModels');
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')
const { getUserSchema } = require('../helpers/validationSchema')
const { isObjectId } = require('../helpers/objectId')
const { buildFeedPipeline, formatFeedResponse } = require('../helpers/feedScoring')
const { getCachedFeed, setCachedFeed } = require('../helpers/redis')

function profileReadyForFeed(user) {
    const budgetMax = user.budget?.[0]?.max
    const ageMin = user.agePreferences?.[0]?.min
    const ageMax = user.agePreferences?.[0]?.max
    return Boolean(
        user.genderPreferences?.length &&
        user.city?.length &&
        budgetMax != null &&
        ageMin != null &&
        ageMax != null
    )
}

router.post('/getUser', validate(getUserSchema, { stripUnknown: true }), asyncHandler(async (req, res, next) => {
    const lookupId = req.body.id || String(req.user._id)
    if (!isObjectId(lookupId)) throw createError.BadRequest('Invalid id')

    const user = await User.findOne({ _id: lookupId }).select('-password')
    if (!user) throw createError.NotFound('User not found')

    const images = await Image.find({ owner: user._id })
    res.send({ user, images })
}))

router.post('/', asyncHandler(async (req, res, next) => {
    const userId = String(req.user._id)
    const cached = await getCachedFeed(userId)

    if (cached) {
        return res.send(cached)
    }

    req.log.debug({ userId }, 'feed cache miss')

    const currUser = await User.findOne({ _id: req.user._id })
    if (!currUser) throw createError.NotFound('User not found')
    if (!profileReadyForFeed(currUser)) {
        return res.send(formatFeedResponse([]))
    }

    const today = new Date()
    const pipeline = buildFeedPipeline(currUser, today)
    const candidates = await User.aggregate(pipeline)
    const payload = formatFeedResponse(candidates)

    await setCachedFeed(userId, payload)

    res.send(payload)
}))

module.exports = router;
