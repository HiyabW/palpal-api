/**
 * @fileoverview Conversation model: direct or group chat threads, such as a listing household.
 */

const mongoose = require('mongoose')
const Schema = mongoose.Schema
const User = require('./userModels')
const Listing = require('./listingModels')

const CONVERSATION_TYPES = ['direct', 'group']

const ConversationSchema = new Schema(
    {
        type: {
            type: String,
            enum: CONVERSATION_TYPES,
            default: 'direct',
            required: true,
        },
        participants: {
            type: [{
                type: mongoose.Schema.Types.ObjectId,
                ref: User,
            }],
            required: true,
            validate: {
                validator(value) {
                    return Array.isArray(value) && value.length >= 2
                },
                message: 'Conversation requires at least two participants',
            },
        },
        listingId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: Listing,
            required: false,
        },
        matchId: {
            type: mongoose.Schema.Types.ObjectId,
            required: false,
        },
    },
    { timestamps: true }
)

ConversationSchema.index({ participants: 1 })
ConversationSchema.index({ listingId: 1, type: 1 })
ConversationSchema.index(
    { listingId: 1, matchId: 1 },
    {
        unique: true,
        partialFilterExpression: {
            listingId: { $type: 'objectId' },
            matchId: { $type: 'objectId' },
        },
    }
)

const Conversation = mongoose.model('conversation', ConversationSchema)

module.exports = Conversation
module.exports.CONVERSATION_TYPES = CONVERSATION_TYPES
