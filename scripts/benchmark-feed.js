require('dotenv').config()

const mongoose = require('mongoose')
const User = require('../models/userModels')
const Match = require('../models/matchModels')
const Image = require('../models/imageModels')
const {
    buildFeedPipeline,
    computeScore,
    formatFeedResponse,
    mapGenderPreferences,
    EXCLUDED_USER_ID,
} = require('../helpers/feedScoring')
const { FEED_MAX_MILES, haversineMiles, userPoint } = require('../helpers/neighborhoods')

const ITERATIONS = 5

function median(values) {
    const sorted = [...values].sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    return sorted.length % 2 === 0
        ? (sorted[mid - 1] + sorted[mid]) / 2
        : sorted[mid]
}

async function loadLegacyFeed(currUser, today) {
    const genderPreferences = mapGenderPreferences(currUser.genderPreferences)

    const users = await User.find({
        gender: { $in: genderPreferences },
        _id: { $ne: EXCLUDED_USER_ID },
        email: { $ne: currUser.email },
        expectedMoveOut: { $gt: today.toISOString() },
    })

    const compatibleUsers = {}
    const scoring = []
    const images = {}

    for (const user of users) {
        if (!withinFeedRadius(currUser, user)) continue
        const alreadyDenied = await Match.find({ from: currUser._id, to: user._id })
        if (alreadyDenied.length === 0) {
            const userImages = await Image.find({ owner: user._id })
            images[user.email] = [...userImages]
            const score = computeScore(currUser, user, today)
            compatibleUsers[user.email] = user
            scoring.push([user.email, score])
        }
    }

    scoring.sort((a, b) => b[1] - a[1])

    const sortedCompatibleUsers = {}
    for (const [email] of scoring) {
        sortedCompatibleUsers[email] = compatibleUsers[email]
    }

    return { compatibleUsers: sortedCompatibleUsers, scoring, images }
}

async function loadAggregatedFeed(currUser, today) {
    const pipeline = buildFeedPipeline(currUser, today)
    const candidates = await User.aggregate(pipeline)
    return formatFeedResponse(candidates)
}

function compareFeedResults(legacy, aggregated) {
    const legacyScores = Object.fromEntries(legacy.scoring)
    const aggregatedScores = Object.fromEntries(aggregated.scoring)
    const legacyEmails = Object.keys(legacyScores).sort()
    const aggregatedEmails = Object.keys(aggregatedScores).sort()

    if (legacyEmails.join(',') !== aggregatedEmails.join(',')) {
        throw new Error('Candidate set mismatch between legacy and aggregation paths')
    }

    for (const email of legacyEmails) {
        if (legacyScores[email] !== aggregatedScores[email]) {
            throw new Error(`Score mismatch for ${email}: legacy=${legacyScores[email]} aggregation=${aggregatedScores[email]}`)
        }
    }

    if (legacy.scoring.map(([email]) => email).join(',') !== aggregated.scoring.map(([email]) => email).join(',')) {
        throw new Error('Sort order mismatch between legacy and aggregation paths')
    }
}

function withinFeedRadius(currUser, candidate) {
    const origin = userPoint(currUser)
    const target = userPoint(candidate)
    if (!origin || !target) return false
    return haversineMiles(origin.lat, origin.lng, target.lat, target.lng) <= FEED_MAX_MILES
}

function isNonEmptyArray(value) {
    return Array.isArray(value) && value.length > 0
}

function getMissingFeedFields(user) {
    const missing = []
    if (!isNonEmptyArray(user.genderPreferences)) missing.push('genderPreferences')
    if (!isNonEmptyArray(user.city)) missing.push('city')
    if (!userPoint(user)) missing.push('location')
    if (!isNonEmptyArray(user.budget)) missing.push('budget')
    if (!isNonEmptyArray(user.agePreferences)) missing.push('agePreferences')
    if (!isNonEmptyArray(user.hobbies)) missing.push('hobbies')
    if (!user.expectedMoveOut) missing.push('expectedMoveOut')
    if (!user.gender) missing.push('gender')
    return missing
}

function isFeedReadyUser(user) {
    return getMissingFeedFields(user).length === 0
}

async function findBenchmarkUser() {
    if (process.env.BENCHMARK_USER_EMAIL) {
        const user = await User.findOne({ email: process.env.BENCHMARK_USER_EMAIL })
        if (!user) {
            throw new Error(`No user found for BENCHMARK_USER_EMAIL=${process.env.BENCHMARK_USER_EMAIL}`)
        }
        return user
    }

    const users = await User.find().limit(20)
    return users.find(isFeedReadyUser) || null
}

async function printUserDiagnostics() {
    const users = await User.find().select('email gender genderPreferences city budget agePreferences hobbies expectedMoveOut').limit(20)
    const total = await User.countDocuments()

    console.log(`\nFound ${total} user(s) in the database.\n`)

    if (users.length === 0) {
        console.log('Register an account in the app, then complete the onboarding survey.')
        return
    }

    for (const user of users) {
        const missing = getMissingFeedFields(user)
        if (missing.length === 0) {
            console.log(`  ✓ ${user.email} — ready for feed benchmark`)
        } else {
            console.log(`  ✗ ${user.email} — missing: ${missing.join(', ')}`)
        }
    }

    console.log('\nTo fix: log in and finish the onboarding survey (all questions + photos).')
    console.log('For a meaningful benchmark you also need other users in the same city/gender pool.')
    console.log('Optional: set BENCHMARK_USER_EMAIL=you@example.com to pick a specific user.\n')
}

async function benchmarkFeed() {
    if (!process.env.MONGODB_URI) {
        console.error('MONGODB_URI is not set. Add it to palpal-api/.env before running this script.')
        process.exit(1)
    }

    let queryCount = 0
    const queryListener = () => { queryCount += 1 }

    console.log('Connecting to MongoDB...')
    try {
        await mongoose.connect(process.env.MONGODB_URI, {
            serverSelectionTimeoutMS: 5000,
        })
    } catch (error) {
        console.error('\nCould not connect to MongoDB.')
        console.error('If using Atlas, add your current IP to Network Access:')
        console.error('  https://cloud.mongodb.com → your cluster → Network Access → Add IP Address')
        console.error('Use "Add Current IP Address", or temporarily allow 0.0.0.0/0 for local dev only.\n')
        throw error
    }
    mongoose.connection.on('commandStarted', queryListener)

    const currUser = await findBenchmarkUser()

    if (!currUser || !isFeedReadyUser(currUser)) {
        console.log('No suitable user found for feed benchmark.')
        await printUserDiagnostics()
        await mongoose.disconnect()
        process.exit(1)
    }

    const today = new Date()
    const pool = await User.find({
        gender: { $in: mapGenderPreferences(currUser.genderPreferences) },
        _id: { $nin: [EXCLUDED_USER_ID, currUser._id] },
        email: { $ne: currUser.email },
        expectedMoveOut: { $gt: today },
    }).select('location')
    const candidateCount = pool.filter((user) => withinFeedRadius(currUser, user)).length

    console.log(`Benchmark user: ${currUser.email}`)
    console.log(`Candidate pool (before swipe filter): ${candidateCount}`)

    const legacy = await loadLegacyFeed(currUser, today)
    const aggregated = await loadAggregatedFeed(currUser, today)
    compareFeedResults(legacy, aggregated)
    console.log(`Score parity check: PASS (${legacy.scoring.length} candidates)`)

    mongoose.connection.removeListener('commandStarted', queryListener)

    const legacyTimings = []
    for (let i = 0; i < ITERATIONS; i += 1) {
        queryCount = 0
        mongoose.connection.on('commandStarted', queryListener)
        const start = performance.now()
        await loadLegacyFeed(currUser, today)
        legacyTimings.push(performance.now() - start)
        mongoose.connection.removeListener('commandStarted', queryListener)
        if (i === 0) {
            console.log(`Legacy query count (1 run): ${queryCount}`)
        }
    }

    const aggregationTimings = []
    for (let i = 0; i < ITERATIONS; i += 1) {
        queryCount = 0
        mongoose.connection.on('commandStarted', queryListener)
        const start = performance.now()
        await loadAggregatedFeed(currUser, today)
        aggregationTimings.push(performance.now() - start)
        mongoose.connection.removeListener('commandStarted', queryListener)
        if (i === 0) {
            console.log(`Aggregation query count (1 run): ${queryCount}`)
        }
    }

    console.log(`Legacy median: ${median(legacyTimings).toFixed(1)}ms`)
    console.log(`Aggregation median: ${median(aggregationTimings).toFixed(1)}ms`)

    await mongoose.disconnect()
}

benchmarkFeed().catch((error) => {
    console.error(error)
    process.exit(1)
})
