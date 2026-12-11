require('dotenv').config()

const mongoose = require('mongoose')
const User = require('../models/userModels')
const { buildFeedPipeline } = require('../helpers/feedScoring')
const { locationFieldsFor } = require('../helpers/neighborhoods')
const { invalidateFeedCache } = require('../helpers/redis')
const {
    SEED_PASSWORD,
    CITY,
    HEYAB_EMAIL,
    HEYAB_SEED_NEIGHBORHOOD_ID,
    upsertAllSeedUsers,
    clearHeyabOutgoingSwipes,
} = require('./seed-data')

async function seedSwipeUsers() {
    if (!process.env.MONGODB_URI) {
        console.error('MONGODB_URI is not set. Add it to palpal-api/.env before running this script.')
        process.exit(1)
    }

    console.log('Connecting to MongoDB...')
    await mongoose.connect(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 5000,
    })

    const seededUsers = await upsertAllSeedUsers()
    console.log(`\nSeeded ${seededUsers.length} users in ${CITY}.`)

    const heyabUser = await User.findOne({ email: HEYAB_EMAIL })
    if (heyabUser) {
        heyabUser.set(locationFieldsFor(HEYAB_SEED_NEIGHBORHOOD_ID))
        await heyabUser.save()
        console.log(
            `Anchored ${HEYAB_EMAIL} to ${HEYAB_SEED_NEIGHBORHOOD_ID} (~80% of seed users in feed range).`
        )
        const removedSwipes = await clearHeyabOutgoingSwipes(heyabUser, seededUsers)
        console.log(
            `Cleared ${removedSwipes} outgoing swipe record(s) from ${HEYAB_EMAIL} to seed users (feed-ready).`
        )

        await invalidateFeedCache(String(heyabUser._id))

        const feedCount = await User.aggregate(buildFeedPipeline(heyabUser, new Date()))
        console.log(`${HEYAB_EMAIL} feed candidates: ${feedCount.length}`)
    } else {
        console.log(`\nSkipped swipe cleanup: ${HEYAB_EMAIL} not found in the database.`)
    }

    console.log(`Password for all seed accounts: ${SEED_PASSWORD}`)
    console.log('\nLog in as heyabw@gmail.com (or any seed email), then open /feed to swipe.\n')

    await mongoose.disconnect()
}

seedSwipeUsers().catch((error) => {
    console.error(error)
    process.exit(1)
})
