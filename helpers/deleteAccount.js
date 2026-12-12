/**
 * @fileoverview Account deletion with a full cascade of the user's data.
 */

const Image = require('../models/imageModels')
const Match = require('../models/matchModels')
const Chat = require('../models/chatModels')
const Conversation = require('../models/conversationModels')
const Listing = require('../models/listingModels')
const ListingInvite = require('../models/listingInviteModels')
const Block = require('../models/blockModels')
const Report = require('../models/reportModels')
const User = require('../models/userModels')
const { deleteObject, extractKeyFromUrl } = require('./storage')
const { invalidateChatCache, invalidateFeedCache } = require('./redis')

/**
 * Hard-deletes a user and cascades their images, matches, chats, conversations, invites,
 * owned listings (and everything attached to them), tenancies, blocks and reports.
 * S3 and Redis cleanup is best-effort; database rows are always removed.
 * @param userId - User to delete.
 * @returns The number of user documents deleted (0 or 1).
 */
async function deleteAccountData(userId) {
    const id = userId

    const images = await Image.find({ owner: id })
    await Promise.all(
        images.map(async (imageDoc) => {
            const key = extractKeyFromUrl(imageDoc.image)
            if (key) {
                try {
                    await deleteObject(key)
                } catch (err) {
                    console.error('[deleteAccount] S3 delete failed:', err.message)
                }
            }
        })
    )
    await Image.deleteMany({ owner: id })

    await Match.deleteMany({ $or: [{ from: id }, { to: id }, { seekerId: id }] })
    await Chat.deleteMany({ $or: [{ from: id }, { to: id }] })

    const conversations = await Conversation.find({ participants: id })
    const conversationIds = conversations.map((c) => c._id)
    if (conversationIds.length) {
        await Chat.deleteMany({ conversationId: { $in: conversationIds } })
        await Conversation.deleteMany({ _id: { $in: conversationIds } })
    }

    await ListingInvite.deleteMany({
        $or: [{ inviterId: id }, { invitee: String(id) }],
    })

    const ownedListings = await Listing.find({ createdBy: id })
    const ownedListingIds = ownedListings.map((listing) => listing._id)
    if (ownedListingIds.length) {
        await ListingInvite.deleteMany({ listingId: { $in: ownedListingIds } })
        await Match.deleteMany({ listingId: { $in: ownedListingIds } })
        await Conversation.deleteMany({ listingId: { $in: ownedListingIds } })
        await Block.deleteMany({ blockedListingId: { $in: ownedListingIds } })
        await Report.deleteMany({ targetListingId: { $in: ownedListingIds } })
        await Listing.deleteMany({ _id: { $in: ownedListingIds } })
    }

    await Listing.updateMany(
        { 'tenants.userId': id },
        { $pull: { tenants: { userId: id } } }
    )

    await Block.deleteMany({
        $or: [{ blockerId: id }, { blockedUserId: id }],
    })
    await Report.deleteMany({
        $or: [{ reporterId: id }, { targetUserId: id }],
    })

    try {
        await invalidateFeedCache(id)
        await invalidateChatCache(id)
    } catch (err) {
        console.error('[deleteAccount] cache invalidate failed:', err.message)
    }

    const deleted = await User.deleteOne({ _id: id })
    return { deletedCount: deleted.deletedCount || 0 }
}

module.exports = {
    deleteAccountData,
}
