/**
 * @fileoverview Identity check models: one Stripe Identity session per user, plus a shared
 * budget counter that caps how many checks are started.
 */

const mongoose = require('mongoose')

const IdentityBudgetSchema = new mongoose.Schema({
    _id: { type: String },
    consumed: { type: Number, default: 0 },
})

const IdentityCheckSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            required: true,
            unique: true,
            index: true,
        },
        sessionId: { type: String, required: true, unique: true },
    },
    { timestamps: true }
)

const IdentityBudget =
    mongoose.models.IdentityBudget ||
    mongoose.model('IdentityBudget', IdentityBudgetSchema)

const IdentityCheck =
    mongoose.models.IdentityCheck ||
    mongoose.model('IdentityCheck', IdentityCheckSchema)

module.exports = { IdentityBudget, IdentityCheck }
