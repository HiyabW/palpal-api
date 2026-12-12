const express = require('express')
const router = express.Router()
const createError = require('http-errors')
const Chat = require('../models/chatModels')
const ChatReadState = require('../models/chatReadStateModels')
const User = require('../models/userModels')
const Match = require('../models/matchModels')
const Conversation = require('../models/conversationModels')
const { ObjectId } = require('mongodb')
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')
const { sendGroupMessageSchema } = require('../helpers/validationSchema')
const { emitToUser, emitToRoom, conversationRoom, flushEmits } = require('../helpers/socket')
const {
    getCachedChats,
    setCachedChats,
    invalidateChatCache,
} = require('../helpers/redis')
const {
    areUsersBlocked,
    getBlockedUserIds,
} = require('../helpers/moderation')
const { listProfileImages } = require('../helpers/syncProfileImages')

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

function userMatchFilter(extra = {}) {
    return {
        isAMatch: true,
        type: { $ne: 'listing' },
        ...extra,
    }
}

async function getMutualMatchIds(currUserId) {
    const yourMatches = await Match.find(
        userMatchFilter({ from: currUserId }),
        { to: 1 }
    )
    const yourMatchesSimplified = yourMatches.map((match) => match.to)

    const matchedWithYou = await Match.find(
        userMatchFilter({ to: currUserId }),
        { from: 1 }
    )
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

async function assertConversationParticipant(conversationId, userId) {
    const conversation = await Conversation.findById(conversationId)
    if (!conversation) throw createError.NotFound('Conversation not found')

    const isParticipant = conversation.participants.some(
        (id) => String(id) === String(userId)
    )
    if (!isParticipant) {
        throw createError.Forbidden('Not authorized to access this conversation')
    }
    return conversation
}

async function fetchDirectMessages(currUserId, partnerId, { before, limit }) {
    const query = {
        $or: [{ from: currUserId, to: partnerId }, { to: currUserId, from: partnerId }],
        conversationId: { $exists: false },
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

async function fetchGroupMessages(conversationId, { before, limit }) {
    const query = { conversationId }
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

async function countUnreadDirect(currUserId, partnerId, lastReadAt) {
    const query = {
        from: partnerId,
        to: currUserId,
        conversationId: { $exists: false },
    }
    if (lastReadAt) {
        query.date = { $gt: lastReadAt }
    }
    return Chat.countDocuments(query)
}

async function buildChatsPayload(currUserId, messageLimit) {
    const mutualMatches = await getMutualMatchIds(currUserId)
    const blockedUserIds = new Set(await getBlockedUserIds(currUserId))
    const visibleMatches = mutualMatches.filter(
        (id) => !blockedUserIds.has(String(id))
    )

    const readStates = await ChatReadState.find({ userId: currUserId }).lean()
    const lastReadByPartner = {}
    for (const state of readStates) {
        lastReadByPartner[String(state.partnerId)] = state.lastReadAt
    }

    const messages = {}
    for (let i = 0; i < visibleMatches.length; ++i) {
        const id = visibleMatches[i]
        const { messages: sortedMessages, hasMore } = await fetchDirectMessages(
            currUserId,
            id,
            { limit: messageLimit }
        )
        const user = await User.findOne({ _id: visibleMatches[i] })
        const name = user?.name
        const userImageArray = await listProfileImages(visibleMatches[i])
        const pfp = userImageArray[0]?.image
        const lastReadAt = lastReadByPartner[String(id)]
        const unreadCount = await countUnreadDirect(currUserId, id, lastReadAt)
        const hasUnread = unreadCount > 0

        messages[visibleMatches[i]] = {
            name,
            id,
            pfp,
            sortedMessages,
            hasMore,
            hasUnread,
            unreadCount,
        }
    }

    const groupConversations = await Conversation.find({
        type: 'group',
        participants: currUserId,
    }).lean()

    const groups = []
    for (const conversation of groupConversations) {
        const { messages: sortedMessages, hasMore } = await fetchGroupMessages(
            conversation._id,
            { limit: messageLimit }
        )
        groups.push({
            id: conversation._id,
            type: conversation.type,
            listingId: conversation.listingId,
            participants: conversation.participants,
            sortedMessages,
            hasMore,
        })
    }

    return { messages, groups }
}

router.post('/getChats', asyncHandler(async (req, res) => {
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

router.post('/getMessages', asyncHandler(async (req, res) => {
    const messageLimit = parseMessageLimit(req.body?.limit)
    const partnerId = req.body?.partnerId
    const conversationId = req.body?.conversationId
    const before = req.body?.before

    if (!partnerId && !conversationId) {
        throw createError.BadRequest('partnerId or conversationId is required')
    }

    const currUserId = ObjectId.createFromHexString(req.user._id)

    if (conversationId) {
        await assertConversationParticipant(conversationId, req.user._id)
        const { messages, hasMore } = await fetchGroupMessages(conversationId, {
            before,
            limit: messageLimit,
        })
        return res.send({ messages, hasMore, type: 'group' })
    }

    const partnerObjectId = ObjectId.createFromHexString(partnerId)
    if (await areUsersBlocked(req.user._id, partnerId)) {
        throw createError.Forbidden('Not authorized to access this conversation')
    }
    await assertMutualMatch(currUserId, partnerObjectId)

    const { messages, hasMore } = await fetchDirectMessages(
        currUserId,
        partnerObjectId,
        { before, limit: messageLimit }
    )

    res.send({ messages, hasMore, type: 'direct' })
}))

router.post('/sendMessage', asyncHandler(async (req, res) => {
    if (!req.body?.to) {
        throw createError.BadRequest('to is required for direct messages')
    }
    if (await areUsersBlocked(req.user._id, req.body.to)) {
        throw createError.Forbidden('Not authorized to message this user')
    }

    const chat = new Chat({
        message: req.body.message,
        to: req.body.to,
        from: req.user._id,
        date: req.body.date || new Date(),
    })
    const savedChat = await chat.save()

    const messagePayload = savedChat.toObject()
    emitToUser(req.body.to, 'new_message', messagePayload)
    await flushEmits()

    await invalidateChatCache(String(req.user._id))
    await invalidateChatCache(String(req.body.to))

    res.send(savedChat)
}))

router.post(
    '/sendGroupMessage',
    validate(sendGroupMessageSchema),
    asyncHandler(async (req, res) => {
        const conversation = await assertConversationParticipant(
            req.body.conversationId,
            req.user._id
        )

        const chat = await Chat.create({
            message: req.body.message,
            from: req.user._id,
            conversationId: conversation._id,
            date: new Date(),
        })

        const messagePayload = chat.toObject()
        emitToRoom(conversationRoom(conversation._id), 'new_message', messagePayload)

        for (const participantId of conversation.participants) {
            if (String(participantId) !== String(req.user._id)) {
                emitToUser(participantId, 'new_message', messagePayload)
                await invalidateChatCache(String(participantId))
            }
        }
        await invalidateChatCache(String(req.user._id))
        await flushEmits()

        res.send(chat)
    })
)

router.post('/markRead', asyncHandler(async (req, res) => {
    const { partnerId } = req.body || {}
    if (
        typeof partnerId !== 'string' ||
        !ObjectId.isValid(partnerId) ||
        partnerId.length !== 24
    ) {
        throw createError.BadRequest('partnerId must be a valid user id')
    }

    const currUserId = ObjectId.createFromHexString(req.user._id)
    const partnerObjectId = ObjectId.createFromHexString(partnerId)
    await assertMutualMatch(currUserId, partnerObjectId)

    const lastReadAt = new Date()
    await ChatReadState.findOneAndUpdate(
        { userId: currUserId, partnerId: partnerObjectId },
        { $set: { lastReadAt } },
        { upsert: true, new: true }
    )

    await invalidateChatCache(String(req.user._id))

    res.send({ partnerId, lastReadAt, hasUnread: false, unreadCount: 0 })
}))

module.exports = router
