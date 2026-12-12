/**
 * @fileoverview Listing model: a Rooms vacancy with its details, photos and tenants.
 */

const mongoose = require('mongoose')
const Schema = mongoose.Schema
const User = require('./userModels')

const LISTING_STATUSES = ['draft', 'live', 'archived']
const TENANT_STATUSES = ['pending', 'accepted']

const TenantSchema = new Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: User,
            required: true,
        },
        status: {
            type: String,
            enum: TENANT_STATUSES,
            required: true,
        },
        joinedAt: {
            type: Date,
            default: Date.now,
        },
    },
    { _id: false }
)

const ListingSchema = new Schema(
    {
        addressNormalized: {
            type: String,
            required: false,
            trim: true,
        },
        neighborhood: {
            type: String,
            required: false,
            trim: true,
        },
        city: {
            type: String,
            required: false,
            trim: true,
        },
        bed: {
            type: Number,
            required: false,
        },
        bath: {
            type: Number,
            required: false,
        },
        rent: {
            type: Number,
            required: false,
        },
        moveInDate: {
            type: Date,
            required: false,
        },
        leaseType: {
            type: String,
            required: false,
        },
        about: {
            type: String,
            required: false,
        },
        photos: {
            type: [String],
            default: [],
        },
        status: {
            type: String,
            enum: LISTING_STATUSES,
            default: 'draft',
        },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: User,
            required: true,
        },
        tenants: {
            type: [TenantSchema],
            default: [],
        },
    },
    { timestamps: true }
)

ListingSchema.index(
    { addressNormalized: 1 },
    {
        unique: true,
        partialFilterExpression: { status: 'live' },
    }
)
ListingSchema.index({ city: 1, status: 1 })
ListingSchema.index({ createdBy: 1, status: 1 })
ListingSchema.index({ 'tenants.userId': 1, status: 1 })

const Listing = mongoose.model('listing', ListingSchema)

module.exports = Listing
module.exports.LISTING_STATUSES = LISTING_STATUSES
module.exports.TENANT_STATUSES = TENANT_STATUSES
