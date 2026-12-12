/**
 * @fileoverview Match routes: person and listing swipes, mutual-match checks and the
 * match_created realtime event.
 */

const express = require('express')
const router = express.Router()
const createError = require('http-errors')
const Match = require('../models/matchModels')
const Listing = require('../models/listingModels')
const User = require('../models/userModels')
const { ObjectId } = require('mongodb')
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')
const {
    saveListingSwipeSchema,
    getListingMatchSchema,
} = require('../helpers/validationSchema')
const { invalidateFeedCache, invalidateChatCache } = require('../helpers/redis')
const { emitToUser } = require('../helpers/realtime')
const { EVENTS, track } = require('../helpers/analytics')
const {
    assertCanActAsLiveTenant,
    assertSeekerAccess,
    isPendingTenant,
    resolveListingMatch,
} = require('../helpers/listingRooms')

/**
 * Sends match_created to both users when a like completes a mutual match.
 * @param fromUserId - User who just swiped.
 * @param toUserId - User they swiped on.
 * @param isPositiveSwipe - Whether the swipe was a like.
 * @returns True when the swipe completed a mutual match.
 */
async function emitMatchCreatedIfMutual(fromUserId, toUserId, isPositiveSwipe) {
    if (!isPositiveSwipe) return false

    const reverseMatch = await Match.findOne({
        from: toUserId,
        to: fromUserId,
        isAMatch: true,
        type: { $ne: 'listing' },
    })

    if (!reverseMatch) return false

    await Promise.all([
        emitToUser(fromUserId, 'match_created', { matchedUserId: String(toUserId) }),
        emitToUser(toUserId, 'match_created', { matchedUserId: String(fromUserId) }),
    ])

    await invalidateChatCache(String(fromUserId))
    await invalidateChatCache(String(toUserId))
    return true
}

/**
 * Records a swipe and, when it completed a match, a `matched` event for each side.
 * @param userId - User who swiped.
 * @param input - Swipe details.
 * @param input.liked - Whether the swipe was a like.
 * @param input.target - `user` or `listing`.
 * @param input.matchedUserIds - Users who just matched (empty when no match).
 */
function trackSwipe(userId, { liked, target, matchedUserIds = [] }) {
    track({
        distinctId: userId,
        event: EVENTS.SWIPED,
        properties: { direction: liked ? 'like' : 'pass', target, matched: matchedUserIds.length > 0 },
    })
    for (const matchedUserId of matchedUserIds) {
        track({ distinctId: matchedUserId, event: EVENTS.MATCHED, properties: { target } })
    }
}

router.post('/saveMatch', asyncHandler(async (req, res) => {
    if (typeof req.body?.to !== 'string' || !ObjectId.isValid(req.body.to)) {
        throw createError.BadRequest('to must be a valid user id')
    }

    const from = ObjectId.createFromHexString(req.user._id)
    const to = ObjectId.createFromHexString(req.body.to)
    const isAMatch = Boolean(req.body.isAMatch)

    // Upsert so a re-swipe does not trip the unique (from, to) index.
    const savedMatch = await Match.findOneAndUpdate(
        { from, to, type: 'user' },
        {
            $set: {
                from,
                to,
                type: 'user',
                isAMatch,
            },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    )

    await invalidateFeedCache(String(req.user._id))
    const matched = await emitMatchCreatedIfMutual(req.user._id, req.body.to, isAMatch)
    trackSwipe(req.user._id, {
        liked: isAMatch,
        target: 'user',
        matchedUserIds: matched ? [req.user._id, req.body.to] : [],
    })

    res.send({ savedMatch })
}))

router.post('/getMatch', asyncHandler(async (req, res) => {
    if (typeof req.body?.to !== 'string' || !ObjectId.isValid(req.body.to)) {
        throw createError.BadRequest('to must be a valid user id')
    }

    const me = ObjectId.createFromHexString(req.user._id)
    const them = ObjectId.createFromHexString(req.body.to)

    // Mutual match = they already liked you (reverse of your swipe).
    // Checking your own like always returns true right after saveMatch.
    const match = await Match.findOne({
        from: them,
        to: me,
        isAMatch: true,
        type: { $ne: 'listing' },
    })
    res.send({ isAMatch: Boolean(match) })
}))

router.post('/unmatch', asyncHandler(async (req, res) => {
    const from = ObjectId.createFromHexString(req.user._id)
    const to = ObjectId.createFromHexString(req.body.to)

    await Match.updateOne(
        { from, to, type: { $ne: 'listing' } },
        { $set: { isAMatch: false } }
    )

    await invalidateFeedCache(String(req.user._id))

    res.send({ isAMatch: false })
}))

router.post(
    '/saveListingSwipe',
    validate(saveListingSwipeSchema),
    asyncHandler(async (req, res) => {
        const { listingId, targetUserId, isAMatch } = req.body
        const listing = await Listing.findById(listingId)
        if (!listing) throw createError.NotFound('Listing not found')
        if (listing.status === 'archived') {
            throw createError.BadRequest('Cannot swipe on an archived listing')
        }

        const currentUser = await User.findById(req.user._id)
        if (!currentUser) throw createError.NotFound('User not found')

        let swipeDoc
        let matchResult = { match: null, conversation: null, created: false }

        if (targetUserId) {
            if (listing.status !== 'live') {
                throw createError.BadRequest('Listing must be live to swipe candidates')
            }
            assertCanActAsLiveTenant(listing, req.user._id)
            if (isPendingTenant(listing, req.user._id)) {
                throw createError.Forbidden('Pending tenants cannot swipe')
            }

            const seeker = await User.findById(targetUserId)
            if (!seeker) throw createError.NotFound('Seeker not found')

            swipeDoc = await Match.findOneAndUpdate(
                {
                    type: 'listing',
                    listingId: listing._id,
                    from: req.user._id,
                    to: targetUserId,
                },
                {
                    $set: {
                        type: 'listing',
                        listingId: listing._id,
                        from: req.user._id,
                        to: targetUserId,
                        seekerId: targetUserId,
                        isAMatch: Boolean(isAMatch),
                    },
                },
                { upsert: true, new: true, setDefaultsOnInsert: true }
            )

            if (isAMatch) {
                matchResult = await resolveListingMatch({
                    listing,
                    seekerId: targetUserId,
                    triggeringTenantId: req.user._id,
                })
            }
        } else {
            assertSeekerAccess(currentUser)

            swipeDoc = await Match.findOneAndUpdate(
                {
                    type: 'listing',
                    listingId: listing._id,
                    from: req.user._id,
                    to: listing.createdBy,
                    seekerId: req.user._id,
                },
                {
                    $set: {
                        type: 'listing',
                        listingId: listing._id,
                        from: req.user._id,
                        to: listing.createdBy,
                        seekerId: req.user._id,
                        isAMatch: Boolean(isAMatch),
                    },
                },
                { upsert: true, new: true, setDefaultsOnInsert: true }
            )

            if (isAMatch) {
                const tenantLike = await Match.findOne({
                    type: 'listing',
                    listingId: listing._id,
                    to: req.user._id,
                    isAMatch: true,
                })
                if (tenantLike) {
                    matchResult = await resolveListingMatch({
                        listing,
                        seekerId: req.user._id,
                        triggeringTenantId: tenantLike.from,
                    })
                }
            }
        }

        trackSwipe(req.user._id, {
            liked: Boolean(isAMatch),
            target: 'listing',
            matchedUserIds: matchResult.created ? matchResult.conversation.participants : [],
        })

        res.send({
            swipe: swipeDoc,
            match: matchResult.match,
            conversation: matchResult.conversation,
            matched: Boolean(matchResult.match),
        })
    })
)

router.post(
    '/getListingMatch',
    validate(getListingMatchSchema),
    asyncHandler(async (req, res) => {
        const { listingId, seekerId } = req.body
        const listing = await Listing.findById(listingId)
        if (!listing) throw createError.NotFound('Listing not found')

        const uid = String(req.user._id)
        const isSeeker = uid === String(seekerId)
        const isTenant = String(listing.createdBy) === uid
            || listing.tenants.some(
                (tenant) => String(tenant.userId) === uid && tenant.status === 'accepted'
            )

        if (!isSeeker && !isTenant) {
            throw createError.Forbidden('Not allowed to view this listing match')
        }

        const match = await Match.findOne({
            type: 'listing',
            listingId,
            seekerId,
            triggeringTenantId: { $exists: true, $ne: null },
            isAMatch: true,
            conversationId: { $exists: true, $ne: null },
        })

        if (!match) {
            return res.send({ isAMatch: false, match: null })
        }

        res.send({
            isAMatch: true,
            match: {
                id: match._id,
                type: match.type,
                listingId: match.listingId,
                seekerId: match.seekerId,
                triggeringTenantId: match.triggeringTenantId,
                conversationId: match.conversationId,
            },
        })
    })
)

module.exports = router
