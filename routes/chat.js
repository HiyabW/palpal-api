/**
 * @fileoverview Chat routes: direct messages between mutual matches, listing group chats,
 * pagination, unread counts and read receipts, with a Redis-cached chats payload.
 */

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
const { emitToUser } = require('../helpers/realtime')
const { EVENTS, track } = require('../helpers/analytics')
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

/**
 * Parses a page size from the query string, clamped to 1..MAX_MESSAGE_LIMIT.
 * @param rawLimit - Raw `limit` query value.
 * @returns The page size, or DEFAULT_MESSAGE_LIMIT when it isn't a number.
 */
function parseMessageLimit(rawLimit) {
    const parsed = parseInt(rawLimit, 10)
    if (Number.isNaN(parsed)) return DEFAULT_MESSAGE_LIMIT
    return Math.min(Math.max(parsed, 1), MAX_MESSAGE_LIMIT)
}

/**
 * Ids present in both lists, compared as strings, without duplicates.
 * @param list1 - First id list (order is kept).
 * @param list2 - Second id list.
 * @returns The shared ids from list1.
 */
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

/**
 * Match query for person-to-person likes (not listing swipes).
 * @param extra - Extra conditions to merge in.
 * @returns The Mongo filter.
 */
function userMatchFilter(extra = {}) {
    return {
        isAMatch: true,
        type: { $ne: 'listing' },
        ...extra,
    }
}

/**
 * Ids of users who liked the current user and were liked back.
 * @param currUserId - Current user id.
 * @returns The mutual match ids.
 */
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

/**
 * Throws 403 unless the partner is a mutual match.
 * @param currUserId - Current user id.
 * @param partnerId - Other user id.
 * @returns Resolves when they are matched.
 * @throws {Forbidden} When they are not a mutual match.
 */
async function assertMutualMatch(currUserId, partnerId) {
    const mutualMatches = await getMutualMatchIds(currUserId)
    const isMutualMatch = mutualMatches.some((id) => id.equals(partnerId))
    if (!isMutualMatch) {
        throw createError.Forbidden('Not authorized to access this conversation')
    }
}

/**
 * Loads a group conversation and checks the user is in it.
 * @param conversationId - Conversation id.
 * @param userId - User id.
 * @returns The conversation.
 * @throws {NotFound} When the conversation doesn't exist.
 * @throws {Forbidden} When the user isn't a participant.
 */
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

/**
 * Newest-first page of chat messages matching a query.
 * @param query - Chat filter.
 * @param page - `before` (ISO date cursor) and `limit`.
 * @returns The messages and whether older ones exist.
 */
async function fetchMessagePage(query, { before, limit }) {
    const pageQuery = before ? { ...query, date: { $lt: new Date(before) } } : query
    const messages = await Chat.find(pageQuery)
        .sort({ date: -1 })
        .limit(limit + 1)
        .lean()

    const hasMore = messages.length > limit
    return {
        messages: hasMore ? messages.slice(0, limit) : messages,
        hasMore,
    }
}

/**
 * Newest-first page of the direct messages between two users.
 * @param currUserId - Current user id.
 * @param partnerId - Other user id.
 * @param page - `before` cursor and `limit`.
 * @returns The messages and whether older ones exist.
 */
function fetchDirectMessages(currUserId, partnerId, page) {
    return fetchMessagePage(
        {
            $or: [{ from: currUserId, to: partnerId }, { to: currUserId, from: partnerId }],
            conversationId: { $exists: false },
        },
        page
    )
}

/**
 * Newest-first page of a group conversation's messages.
 * @param conversationId - Conversation id.
 * @param page - `before` cursor and `limit`.
 * @returns The messages and whether older ones exist.
 */
function fetchGroupMessages(conversationId, page) {
    return fetchMessagePage({ conversationId }, page)
}

/**
 * Counts direct messages from the partner newer than the last read time.
 * @param currUserId - Current user id.
 * @param partnerId - Other user id.
 * @param lastReadAt - When the user last read this chat, if ever.
 * @returns The unread count.
 */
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

/**
 * Builds the chats screen payload: one entry per visible mutual match plus the user's group chats.
 * @param currUserId - Current user id.
 * @param messageLimit - Messages to include per chat.
 * @returns The direct chats keyed by partner id and the group chats.
 */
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
    for (const id of visibleMatches) {
        const { messages: sortedMessages, hasMore } = await fetchDirectMessages(
            currUserId,
            id,
            { limit: messageLimit }
        )
        const user = await User.findOne({ _id: id })
        const userImageArray = await listProfileImages(id)
        const unreadCount = await countUnreadDirect(currUserId, id, lastReadByPartner[String(id)])

        messages[id] = {
            name: user?.name,
            id,
            pfp: userImageArray[0]?.image,
            sortedMessages,
            hasMore,
            hasUnread: unreadCount > 0,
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
    track({ distinctId: req.user._id, event: EVENTS.MESSAGE_SENT, properties: { conversation: 'direct' } })

    const messagePayload = savedChat.toObject()
    await emitToUser(req.body.to, 'new_message', messagePayload)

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
        track({ distinctId: req.user._id, event: EVENTS.MESSAGE_SENT, properties: { conversation: 'group' } })

        const messagePayload = chat.toObject()
        for (const participantId of conversation.participants) {
            if (String(participantId) !== String(req.user._id)) {
                await emitToUser(participantId, 'new_message', messagePayload)
                await invalidateChatCache(String(participantId))
            }
        }
        await invalidateChatCache(String(req.user._id))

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
