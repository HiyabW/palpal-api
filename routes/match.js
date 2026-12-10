const express = require('express')
const router = express.Router()
const createError = require('http-errors')
const Match = require('../models/matchModels')
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')
const { saveMatchSchema, matchPartnerSchema } = require('../helpers/validationSchema')
const { toObjectId } = require('../helpers/objectId')
const { invalidateFeedCache, invalidateChatCache } = require('../helpers/redis')
const { getIO } = require('../helpers/socket')
const logger = require('../helpers/logger')

async function emitMatchCreatedIfMutual(fromUserId, toUserId, isPositiveSwipe) {
    if (!isPositiveSwipe) return

    const reverseMatch = await Match.findOne({
        from: toUserId,
        to: fromUserId,
        isAMatch: true,
    })

    if (!reverseMatch) return

    try {
        const io = getIO()
        io.to(String(fromUserId)).emit('match_created', { matchedUserId: String(toUserId) })
        io.to(String(toUserId)).emit('match_created', { matchedUserId: String(fromUserId) })
    } catch (err) {
        logger.warn({ err, fromUserId: String(fromUserId), toUserId: String(toUserId) }, 'failed to emit match_created')
    }

    await invalidateChatCache(String(fromUserId))
    await invalidateChatCache(String(toUserId))
}

router.post('/saveMatch', validate(saveMatchSchema, { stripUnknown: true }), asyncHandler(async (req, res, next) => {
    const match = new Match({
        from: req.user._id,
        to: req.body.to,
        isAMatch: req.body.isAMatch,
    })

    let savedMatch
    try {
        savedMatch = await match.save()
    } catch (err) {
        if (err?.code === 11000) {
            throw createError.Conflict('Match already exists')
        }
        throw err
    }

    await invalidateFeedCache(String(req.user._id))
    await emitMatchCreatedIfMutual(req.user._id, req.body.to, req.body.isAMatch)

    res.send({ savedMatch })
}))

router.post('/getMatch', validate(matchPartnerSchema, { stripUnknown: true }), asyncHandler(async (req, res, next) => {
    const from = toObjectId(req.user._id, 'id')
    const to = toObjectId(req.body.to, 'to')

    const match = await Match.findOne({ from, to, isAMatch: true })
    res.send({ isAMatch: Boolean(match) })
}))

router.post('/unmatch', validate(matchPartnerSchema, { stripUnknown: true }), asyncHandler(async (req, res, next) => {
    const from = toObjectId(req.user._id, 'id')
    const to = toObjectId(req.body.to, 'to')

    await Match.updateOne({ from, to }, { $set: { isAMatch: false } })
    await invalidateFeedCache(String(req.user._id))

    res.send({ isAMatch: false })
}))

module.exports = router;
