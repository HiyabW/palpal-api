require('dotenv').config()

const mongoose = require('mongoose')
const User = require('../models/userModels')
const { invalidateFeedCache, invalidateChatCache } = require('../helpers/redis')
const {
    SEED_PASSWORD,
    HEYAB_EMAIL,
    upsertAllSeedUsers,
    seedHeyabMutualMatches,
    seedHeyabChatMessages,
} = require('./seed-data')

const MUTUAL_MATCH_RATE = 1

async function seedChatUsers() {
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
        const matchedUsers = await seedHeyabMutualMatches(heyabUser, seededUsers, MUTUAL_MATCH_RATE)
        console.log(
            `Pre-matched ${matchedUsers.length}/${seededUsers.length} seed users with ${HEYAB_EMAIL} (${Math.round(MUTUAL_MATCH_RATE * 100)}%).`
        )

        const messageCount = await seedHeyabChatMessages(heyabUser, matchedUsers)
        console.log(
            `Seeded ${messageCount} chat messages between ${HEYAB_EMAIL} and each matched user.`
        )

        await invalidateFeedCache(String(heyabUser._id))
        await invalidateChatCache(String(heyabUser._id))
        console.log(`Invalidated feed + chat cache for ${HEYAB_EMAIL}.`)
    } else {
        console.log(`\nSkipped chat seeding: ${HEYAB_EMAIL} not found in the database.`)
    }

    console.log(`Password for all seed accounts: ${SEED_PASSWORD}`)
    console.log('\nLog in as heyabw@gmail.com and open /chat to test conversations.')
    console.log('Note: run npm run seed:swipe before feed/swiping — this script pre-matches everyone.\n')

    await mongoose.disconnect()
}

seedChatUsers().catch((error) => {
    console.error(error)
    process.exit(1)
})
