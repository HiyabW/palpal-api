/**
 * @fileoverview Report model: a safety report against a user or a listing.
 */

const mongoose = require('mongoose')
const Schema = mongoose.Schema

const ReportSchema = new Schema({
    reporterId: {
        type: Schema.Types.ObjectId,
        ref: 'user',
        required: true,
        index: true,
    },
    targetType: {
        type: String,
        enum: ['user', 'listing'],
        required: true,
    },
    targetUserId: {
        type: Schema.Types.ObjectId,
        ref: 'user',
        required: false,
        index: true,
    },
    targetListingId: {
        type: Schema.Types.ObjectId,
        ref: 'listing',
        required: false,
        index: true,
    },
    reason: {
        type: String,
        required: true,
        trim: true,
        maxlength: 1000,
    },
    createdAt: {
        type: Date,
        default: Date.now,
    },
})

const Report = mongoose.model('report', ReportSchema)
module.exports = Report
