const express = require('express')
const router = express.Router()
const Match = require('../models/matchModels')
const { ObjectId } = require('mongodb')
const asyncHandler = require('../helpers/asyncHandler')
const { invalidateFeedCache, invalidateChatCache } = require('../helpers/redis')
const { getIO } = require('../helpers/socket')

async function emitMatchCreatedIfMutual(fromUserId, toUserId, isPositiveSwipe) {
    if (!isPositiveSwipe) return

    const reverseMatch = await Match.findOne({
        from: toUserId,
        to: fromUserId,
        isAMatch: true,
    })

    if (!reverseMatch) return

    const io = getIO()
    io.to(String(fromUserId)).emit('match_created', { matchedUserId: String(toUserId) })
    io.to(String(toUserId)).emit('match_created', { matchedUserId: String(fromUserId) })

    await invalidateChatCache(String(fromUserId))
    await invalidateChatCache(String(toUserId))
}

router.post('/saveMatch', asyncHandler(async (req, res, next) => {
    const match = new Match({ ...req.body, from: req.user._id })
    const savedMatch = await match.save()

    await invalidateFeedCache(String(req.user._id))
    await emitMatchCreatedIfMutual(req.user._id, req.body.to, req.body.isAMatch)

    res.send({ savedMatch })
}))

router.post('/getMatch', asyncHandler(async (req, res, next) => {
    const from = ObjectId.createFromHexString(req.user._id)
    const to = ObjectId.createFromHexString(req.body.to)

    console.log({ from, to, isAMatch: true })
    const match = await Match.findOne({ from, to, isAMatch: true })
    if (match) {
        res.send({ isAMatch: true })
    }
    else {
        res.send({ isAMatch: false })
    }
}))

router.post('/unmatch', asyncHandler(async (req, res, next) => {
    const from = ObjectId.createFromHexString(req.user._id)
    const to = ObjectId.createFromHexString(req.body.to)

    console.log({ from, to, isAMatch: true })
    const match = await Match.updateOne({ from, to}, {$set:{isAMatch: false} })

    await invalidateFeedCache(String(req.user._id))

    if (match) {
        res.send({ isAMatch: false })
    }
    else {
        res.send({ isAMatch: false })
    }
}))

module.exports = router;
