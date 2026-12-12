/**
 * @fileoverview Chat model: one direct or group chat message.
 */

const mongoose = require('mongoose')
const Schema = mongoose.Schema
const User = require('./userModels')
const Conversation = require('./conversationModels')

const ChatSchema = new Schema({
    message: {
        type: String,
        required: true,
    },
    from: {
        type: mongoose.Schema.Types.ObjectId,
        ref: User,
    },
    to: {
        type: mongoose.Schema.Types.ObjectId,
        ref: User,
        required: false,
    },
    conversationId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: Conversation,
        required: false,
    },
    date: {
        type: Date,
    },
})

ChatSchema.index({ from: 1, to: 1, date: -1 })
ChatSchema.index({ conversationId: 1, date: -1 })

const Chat = mongoose.model('chat', ChatSchema)
module.exports = Chat
