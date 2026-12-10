const express = require('express')
const router = express.Router()
const createError = require('http-errors')
const Chat = require('../models/chatModels')
const User = require('../models/userModels')
const Match = require('../models/matchModels')
const Image = require('../models/imageModels')
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')
const { getChatsSchema, getMessagesSchema, sendMessageSchema } = require('../helpers/validationSchema')
const { toObjectId } = require('../helpers/objectId')
const { getIO } = require('../helpers/socket')
const logger = require('../helpers/logger')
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
        throw createError.Forbidden('Not authorized to access this conversation')
    }
}

async function fetchConversationMessages(currUserId, partnerId, { before, limit }) {
    const query = {
        $or: [{ from: currUserId, to: partnerId }, { to: currUserId, from: partnerId }],
    }

    if (before) {
        const beforeDate = new Date(before)
        if (Number.isNaN(beforeDate.getTime())) {
            throw createError.BadRequest('Invalid before timestamp')
        }
        query.date = { $lt: beforeDate }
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

    for (const id of mutualMatches) {
        const { messages: sortedMessages, hasMore } = await fetchConversationMessages(
            currUserId,
            id,
            { limit: messageLimit }
        )
        const user = await User.findOne({ _id: id }).select('name')
        if (!user) {
            logger.warn({ partnerId: String(id) }, 'skipping chat with missing user')
            continue
        }

        const userImageArray = await Image.find({ owner: id }).limit(1)
        messages[id] = {
            name: user.name,
            id,
            pfp: userImageArray[0]?.image || null,
            sortedMessages,
            hasMore,
        }
    }

    return { messages }
}

router.post('/getChats', validate(getChatsSchema, { stripUnknown: true }), asyncHandler(async (req, res, next) => {
    const messageLimit = parseMessageLimit(req.body?.limit)
    const userId = String(req.user._id)
    const currUserId = toObjectId(req.user._id, 'id')

    const cached = await getCachedChats(userId, messageLimit)
    if (cached) {
        return res.send(cached)
    }

    req.log.debug({ userId }, 'chat cache miss')

    const payload = await buildChatsPayload(currUserId, messageLimit)
    await setCachedChats(userId, messageLimit, payload)

    res.send(payload)
}))

router.post('/getMessages', validate(getMessagesSchema, { stripUnknown: true }), asyncHandler(async (req, res, next) => {
    const messageLimit = parseMessageLimit(req.body?.limit)
    const currUserId = toObjectId(req.user._id, 'id')
    const partnerObjectId = toObjectId(req.body.partnerId, 'partnerId')

    await assertMutualMatch(currUserId, partnerObjectId)

    const { messages, hasMore } = await fetchConversationMessages(
        currUserId,
        partnerObjectId,
        { before: req.body.before, limit: messageLimit }
    )

    res.send({ messages, hasMore })
}))

router.post('/sendMessage', validate(sendMessageSchema, { stripUnknown: true }), asyncHandler(async (req, res, next) => {
    const currUserId = toObjectId(req.user._id, 'id')
    const partnerObjectId = toObjectId(req.body.to, 'to')
    await assertMutualMatch(currUserId, partnerObjectId)

    const chat = new Chat({
        message: req.body.message,
        to: partnerObjectId,
        from: currUserId,
        date: req.body.date || new Date(),
    })
    const savedChat = await chat.save()
    const messagePayload = savedChat.toObject()

    try {
        getIO().to(String(partnerObjectId)).emit('new_message', messagePayload)
    } catch (err) {
        req.log.error({ err }, 'failed to emit new_message')
    }

    await invalidateChatCache(String(currUserId))
    await invalidateChatCache(String(partnerObjectId))

    res.send(savedChat)
}))

module.exports = router;
