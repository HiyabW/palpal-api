/**
 * @fileoverview Block model: a user blocking another user or a listing.
 */

const mongoose = require('mongoose')
const Schema = mongoose.Schema

const BlockSchema = new Schema({
    blockerId: {
        type: Schema.Types.ObjectId,
        ref: 'user',
        required: true,
        index: true,
    },
    blockedUserId: {
        type: Schema.Types.ObjectId,
        ref: 'user',
        required: false,
        index: true,
    },
    blockedListingId: {
        type: Schema.Types.ObjectId,
        ref: 'listing',
        required: false,
        index: true,
    },
    createdAt: {
        type: Date,
        default: Date.now,
    },
})

BlockSchema.index(
    { blockerId: 1, blockedUserId: 1 },
    {
        unique: true,
        partialFilterExpression: { blockedUserId: { $type: 'objectId' } },
    }
)

BlockSchema.index(
    { blockerId: 1, blockedListingId: 1 },
    {
        unique: true,
        partialFilterExpression: { blockedListingId: { $type: 'objectId' } },
    }
)

const Block = mongoose.model('block', BlockSchema)
module.exports = Block
