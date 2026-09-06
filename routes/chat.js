const express = require('express')
const router = express.Router()
const Chat = require('../models/chatModels')
const User = require('../models/userModels')
const Match = require('../models/matchModels')
const Image = require('../models/imageModels')
const { ObjectId } = require('mongodb')
const asyncHandler = require('../helpers/asyncHandler')
const { getIO } = require('../helpers/socket')
const {
    getCachedChats,
    setCachedChats,
    invalidateChatCache,
} = require('../helpers/redis')

const DEFAULT_MESSAGE_LIMIT = 25
const MAX_MESSAGE_LIMIT = 100

function parseMessageLimit(rawLimit) {
    const parsed = parseInt(rawLimit, 10)
    if (Number.isNaN(parsed)) return DEFAULT_MESSAGE_LIMIT
    return Math.min(Math.max(parsed, 1), MAX_MESSAGE_LIMIT)
}

function getCommonElements(list1, list2) {
    const set2 = new Set(list2.map(String))
    const seen = new Set()
    const commonElements = []
    for (const id of list1) {
        const key = String(id)
        if (set2.has(key) && !seen.has(key)) {
            seen.add(key)
            commonElements.push(id)
        }
    }
    return commonElements
}

async function getMutualMatchIds(currUserId) {
    const yourMatches = await Match.find({ isAMatch: true, from: currUserId }, { to: 1 })
    const yourMatchesSimplified = yourMatches.map((match) => match.to)

    const matchedWithYou = await Match.find({ isAMatch: true, to: currUserId }, { from: 1 })
    const matchedWithYouSimplified = matchedWithYou.map((match) => match.from)

    return getCommonElements(yourMatchesSimplified, matchedWithYouSimplified)
}

async function assertMutualMatch(currUserId, partnerId) {
    const mutualMatches = await getMutualMatchIds(currUserId)
    const isMutualMatch = mutualMatches.some((id) => id.equals(partnerId))
    if (!isMutualMatch) {
        const error = new Error('Not authorized to access this conversation')
        error.status = 403
        throw error
    }
}

async function fetchConversationMessages(currUserId, partnerId, { before, limit }) {
    const query = {
        $or: [{ from: currUserId, to: partnerId }, { to: currUserId, from: partnerId }],
    }

    if (before) {
        query.date = { $lt: new Date(before) }
    }

    const messages = await Chat.find(query)
        .sort({ date: -1 })
        .limit(limit + 1)
        .lean()

    const hasMore = messages.length > limit
    return {
        messages: hasMore ? messages.slice(0, limit) : messages,
        hasMore,
    }
}

async function buildChatsPayload(currUserId, messageLimit) {
    const mutualMatches = await getMutualMatchIds(currUserId)

    const messages = {}
    for (let i = 0; i < mutualMatches.length; ++i) {
        const id = mutualMatches[i]
        const { messages: sortedMessages, hasMore } = await fetchConversationMessages(
            currUserId,
            id,
            { limit: messageLimit }
        )
        const user = await User.findOne({ _id: mutualMatches[i] })
        const name = user.name
        const userImageArray = await Image.find({ owner: mutualMatches[i] })
        const pfp = userImageArray[0].image

        messages[mutualMatches[i]] = { name, id, pfp, sortedMessages, hasMore }
    }

    return { messages }
}

router.post('/getChats', asyncHandler(async (req, res, next) => {
    const messageLimit = parseMessageLimit(req.body?.limit)
    const userId = String(req.user._id)
    const currUserId = ObjectId.createFromHexString(req.user._id)

    const cached = await getCachedChats(userId, messageLimit)
    if (cached) {
        return res.send(cached)
    }

    console.log(`[redis] chat cache MISS userId=${userId}`)

    const payload = await buildChatsPayload(currUserId, messageLimit)
    await setCachedChats(userId, messageLimit, payload)

    res.send(payload)
}))

router.post('/getMessages', asyncHandler(async (req, res, next) => {
    const messageLimit = parseMessageLimit(req.body?.limit)
    const partnerId = req.body?.partnerId
    const before = req.body?.before

    if (!partnerId) {
        const error = new Error('partnerId is required')
        error.status = 400
        throw error
    }

    const currUserId = ObjectId.createFromHexString(req.user._id)
    const partnerObjectId = ObjectId.createFromHexString(partnerId)

    await assertMutualMatch(currUserId, partnerObjectId)

    const { messages, hasMore } = await fetchConversationMessages(
        currUserId,
        partnerObjectId,
        { before, limit: messageLimit }
    )

    res.send({ messages, hasMore })
}))

router.post('/sendMessage', asyncHandler(async (req, res, next) => {
    const chat = new Chat({ ...req.body, from: req.user._id })
    const savedChat = await chat.save()

    const messagePayload = savedChat.toObject()
    getIO().to(String(req.body.to)).emit('new_message', messagePayload)

    await invalidateChatCache(String(req.user._id))
    await invalidateChatCache(String(req.body.to))

    res.send(savedChat)
}))

module.exports = router;
