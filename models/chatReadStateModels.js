/**
 * @fileoverview Chat read state model: when a user last read a direct chat with a partner.
 */

const mongoose = require('mongoose')
const Schema = mongoose.Schema
const User = require('./userModels')

const ChatReadStateSchema = new Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: User,
        required: true,
    },
    partnerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: User,
        required: true,
    },
    lastReadAt: {
        type: Date,
        required: true,
    },
})

ChatReadStateSchema.index({ userId: 1, partnerId: 1 }, { unique: true })

const ChatReadState = mongoose.model('chatReadState', ChatReadStateSchema)
module.exports = ChatReadState
