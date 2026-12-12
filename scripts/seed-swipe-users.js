require('dotenv').config()

const mongoose = require('mongoose')
const User = require('../models/userModels')
const { buildFeedPipeline } = require('../helpers/feedScoring')
const { locationFieldsFor, userPoint } = require('../helpers/neighborhoods')
const { invalidateFeedCache } = require('../helpers/redis')
const {
    SEED_PASSWORD,
    HEYAB_EMAIL,
    upsertAllSeedUsers,
    clearHeyabOutgoingSwipes,
    seedIncomingLikesToHeyab,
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
    console.log(
        `\nSeeded ${seededUsers.length} users across PadPal neighborhood options (LA & NY).`
    )

    const heyabUser = await User.findOne({ email: HEYAB_EMAIL })
    if (heyabUser) {
        if (!userPoint(heyabUser)) {
            heyabUser.set(locationFieldsFor('santa-monica'))
            await heyabUser.save()
            console.log(`Set ${HEYAB_EMAIL} neighborhood to Santa Monica so the distance feed can run.`)
        }
        const removedSwipes = await clearHeyabOutgoingSwipes(heyabUser, seededUsers)
        console.log(
            `Cleared ${removedSwipes} outgoing swipe record(s) from ${HEYAB_EMAIL} to seed users (feed-ready).`
        )

        const likers = await seedIncomingLikesToHeyab(heyabUser, seededUsers)
        console.log(
            `${likers}/${seededUsers.length} seed users already swiped right on ${HEYAB_EMAIL} (swipe right back to match).`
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
