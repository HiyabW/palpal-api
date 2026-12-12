/**
 * @fileoverview Neighborhood model: a neighborhood with its metro and map point.
 */

const mongoose = require('mongoose')
const Schema = mongoose.Schema

const NeighborhoodSchema = new Schema(
    {
        id: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
        },
        name: {
            type: String,
            required: true,
            trim: true,
        },
        metro: {
            type: String,
            enum: ['los-angeles', 'new-york'],
            required: true,
        },
        city: {
            type: String,
            required: true,
            trim: true,
        },
        lat: {
            type: Number,
            required: true,
        },
        lng: {
            type: Number,
            required: true,
        },
    },
    { timestamps: true }
)

NeighborhoodSchema.index({ metro: 1, name: 1 })

const Neighborhood = mongoose.model('neighborhood', NeighborhoodSchema)
module.exports = Neighborhood
