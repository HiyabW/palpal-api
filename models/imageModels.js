/**
 * @fileoverview Image model: a user's profile photo with its display order.
 */

const mongoose = require('mongoose')
const Schema = mongoose.Schema
const User = require('./userModels')

const ImageSchema = new Schema({
    owner: {
        type: mongoose.Schema.Types.ObjectId,
        ref: User,
        required: true,
        lowercase: true,
    },
    image: {
        type: String,
        required: true
    },
    order: {
        type: Number,
        required: true,
        default: 0,
        min: 0,
    },
})

ImageSchema.index({ owner: 1, order: 1 })

const Image = mongoose.model('image', ImageSchema)
module.exports = Image
