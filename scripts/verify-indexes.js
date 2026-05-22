require('dotenv').config()

const mongoose = require('mongoose')
const User = require('../models/userModels')
const Match = require('../models/matchModels')
const Chat = require('../models/chatModels')
const Image = require('../models/imageModels')

function getWinningPlan(explainResult) {
    return explainResult?.queryPlanner?.winningPlan
        || explainResult?.[0]?.queryPlanner?.winningPlan
}

function planUsesIndex(plan) {
    if (!plan) return false
    if (plan.stage === 'IXSCAN') return true
    if (plan.inputStage?.stage === 'IXSCAN') return true
    if (plan.inputStage?.inputStage?.stage === 'IXSCAN') return true
    return false
}

async function verifyIndex(model, filter, label) {
    const explainResult = await model.find(filter).explain('executionStats')
    const plan = getWinningPlan(explainResult)
    const usesIndex = planUsesIndex(plan)
    const stage = plan?.stage || plan?.inputStage?.stage || 'unknown'

    console.log(`${usesIndex ? 'PASS' : 'FAIL'} ${label} (stage: ${stage})`)
    return usesIndex
}

async function verifyIndexes() {
    await mongoose.connect(process.env.MONGODB_URI)
    await Promise.all([
        User.syncIndexes(),
        Match.syncIndexes(),
        Chat.syncIndexes(),
        Image.syncIndexes(),
    ])

    const sampleUser = await User.findOne()
    if (!sampleUser) {
        console.log('No users in database — create test data before running verify-indexes.')
        process.exit(1)
    }

    const userId = sampleUser._id
    const results = await Promise.all([
        verifyIndex(
            User,
            {
                gender: sampleUser.gender,
                city: sampleUser.city,
                expectedMoveOut: { $gt: new Date() },
            },
            'User feed filter (city, gender, expectedMoveOut)'
        ),
        verifyIndex(
            Match,
            { from: userId, to: userId },
            'Match lookup (from, to)'
        ),
        verifyIndex(
            Match,
            { from: userId, isAMatch: true },
            'Match feed exclusion (from, isAMatch)'
        ),
        verifyIndex(
            Chat,
            { from: userId, to: userId },
            'Chat history (from, to)'
        ),
        verifyIndex(
            Image,
            { owner: userId },
            'Image lookup (owner)'
        ),
    ])

    await mongoose.disconnect()
    process.exit(results.every(Boolean) ? 0 : 1)
}

verifyIndexes().catch((error) => {
    console.error(error)
    process.exit(1)
})
