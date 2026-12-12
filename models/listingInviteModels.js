/**
 * @fileoverview Listing invite model: an invitation to join a listing as a tenant.
 */

const mongoose = require('mongoose')
const Schema = mongoose.Schema
const User = require('./userModels')
const Listing = require('./listingModels')

const INVITE_STATUSES = ['pending', 'accepted', 'declined']

const ListingInviteSchema = new Schema(
    {
        listingId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: Listing,
            required: true,
        },
        inviterId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: User,
            required: true,
        },
        invitee: {
            type: String,
            required: true,
            trim: true,
        },
        status: {
            type: String,
            enum: INVITE_STATUSES,
            default: 'pending',
        },
    },
    { timestamps: true }
)

ListingInviteSchema.index({ listingId: 1 })
ListingInviteSchema.index({ invitee: 1, status: 1 })
ListingInviteSchema.index(
    { listingId: 1, invitee: 1 },
    { unique: true }
)

const ListingInvite = mongoose.model('listingInvite', ListingInviteSchema)

module.exports = ListingInvite
module.exports.INVITE_STATUSES = INVITE_STATUSES
