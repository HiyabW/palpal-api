/**
 * @fileoverview Safety routes: report and block people or listings, list and undo blocks.
 */

const express = require('express')
const router = express.Router()
const createError = require('http-errors')
const User = require('../models/userModels')
const Listing = require('../models/listingModels')
const Report = require('../models/reportModels')
const Block = require('../models/blockModels')
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')
const {
    reportSchema,
    blockSchema,
    unblockSchema,
} = require('../helpers/validationSchema')
const { invalidateFeedCache, invalidateChatCache } = require('../helpers/redis')

/**
 * Clears a user's cached feed and chats so blocks take effect at once.
 * @param userId - User id.
 * @returns Resolves once both caches are cleared.
 */
async function invalidateViewerCaches(userId) {
    await Promise.all([
        invalidateFeedCache(String(userId)),
        invalidateChatCache(String(userId)),
    ])
}

router.post(
    '/report',
    validate(reportSchema),
    asyncHandler(async (req, res) => {
        const { targetType, targetUserId, targetListingId, reason } = req.body
        const reporterId = req.user._id

        if (targetType === 'user') {
            if (!targetUserId) {
                throw createError.BadRequest('targetUserId is required for user reports')
            }
            if (String(targetUserId) === String(reporterId)) {
                throw createError.BadRequest('Cannot report yourself')
            }
            const user = await User.findById(targetUserId)
            if (!user) throw createError.NotFound('User not found')
        } else {
            if (!targetListingId) {
                throw createError.BadRequest(
                    'targetListingId is required for listing reports'
                )
            }
            const listing = await Listing.findById(targetListingId)
            if (!listing) throw createError.NotFound('Listing not found')
        }

        const report = await Report.create({
            reporterId,
            targetType,
            targetUserId: targetType === 'user' ? targetUserId : undefined,
            targetListingId: targetType === 'listing' ? targetListingId : undefined,
            reason,
        })

        res.status(201).send({
            report: {
                id: report._id,
                targetType: report.targetType,
                targetUserId: report.targetUserId,
                targetListingId: report.targetListingId,
                reason: report.reason,
                createdAt: report.createdAt,
            },
        })
    })
)

router.post(
    '/block',
    validate(blockSchema),
    asyncHandler(async (req, res) => {
        const { blockedUserId, blockedListingId } = req.body
        const blockerId = req.user._id

        if (Boolean(blockedUserId) === Boolean(blockedListingId)) {
            throw createError.BadRequest(
                'Provide exactly one of blockedUserId or blockedListingId'
            )
        }

        if (blockedUserId) {
            if (String(blockedUserId) === String(blockerId)) {
                throw createError.BadRequest('Cannot block yourself')
            }
            const user = await User.findById(blockedUserId)
            if (!user) throw createError.NotFound('User not found')
        } else {
            const listing = await Listing.findById(blockedListingId)
            if (!listing) throw createError.NotFound('Listing not found')
        }

        const filter = blockedUserId
            ? { blockerId, blockedUserId }
            : { blockerId, blockedListingId }

        let block = await Block.findOne(filter)
        if (!block) {
            block = await Block.create(filter)
        }

        await invalidateViewerCaches(blockerId)

        res.status(201).send({
            block: {
                id: block._id,
                blockedUserId: block.blockedUserId,
                blockedListingId: block.blockedListingId,
                createdAt: block.createdAt,
            },
        })
    })
)

router.delete(
    '/block',
    validate(unblockSchema),
    asyncHandler(async (req, res) => {
        const { blockedUserId, blockedListingId } = req.body
        const blockerId = req.user._id

        if (Boolean(blockedUserId) === Boolean(blockedListingId)) {
            throw createError.BadRequest(
                'Provide exactly one of blockedUserId or blockedListingId'
            )
        }

        const filter = blockedUserId
            ? { blockerId, blockedUserId }
            : { blockerId, blockedListingId }

        const result = await Block.deleteOne(filter)
        if (!result.deletedCount) {
            throw createError.NotFound('Block not found')
        }

        await invalidateViewerCaches(blockerId)
        res.send({ ok: true })
    })
)

router.get(
    '/blocks',
    asyncHandler(async (req, res) => {
        const blocks = await Block.find({ blockerId: req.user._id })
            .sort({ createdAt: -1 })
            .lean()

        res.send({
            blocks: blocks.map((block) => ({
                id: block._id,
                blockedUserId: block.blockedUserId,
                blockedListingId: block.blockedListingId,
                createdAt: block.createdAt,
            })),
        })
    })
)

module.exports = router
