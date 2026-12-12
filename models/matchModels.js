/**
 * @fileoverview Match model: a swipe between users or on a listing, and whether it was a like.
 */

const mongoose = require('mongoose')
const Schema = mongoose.Schema
const User = require('./userModels')
const Listing = require('./listingModels')

const MATCH_TYPES = ['user', 'listing']

const MatchSchema = new Schema({
    from: {
        type: mongoose.Schema.Types.ObjectId,
        ref: User,
        required: true,
    },
    to: {
        type: mongoose.Schema.Types.ObjectId,
        ref: User,
        required: true,
    },
    isAMatch: {
        type: Boolean,
        required: true,
    },
    type: {
        type: String,
        enum: MATCH_TYPES,
        default: 'user',
    },
    listingId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: Listing,
        required: false,
    },
    seekerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: User,
        required: false,
    },
    triggeringTenantId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: User,
        required: false,
    },
    conversationId: {
        type: mongoose.Schema.Types.ObjectId,
        required: false,
    },
})

MatchSchema.index(
    { from: 1, to: 1 },
    {
        unique: true,
        partialFilterExpression: { type: 'user' },
    }
)
MatchSchema.index(
    { listingId: 1, from: 1, to: 1 },
    {
        unique: true,
        partialFilterExpression: { type: 'listing' },
    }
)
MatchSchema.index({ from: 1, isAMatch: 1 })
MatchSchema.index({ to: 1, type: 1, isAMatch: 1, _id: -1 })
MatchSchema.index({ listingId: 1, type: 1, isAMatch: 1 })
MatchSchema.index({ seekerId: 1, listingId: 1, type: 1 })

const Match = mongoose.model('match', MatchSchema)
module.exports = Match
module.exports.MATCH_TYPES = MATCH_TYPES
