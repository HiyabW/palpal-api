require('dotenv').config()

const mongoose = require('mongoose')
const User = require('../models/userModels')
const { buildFeedPipeline } = require('../helpers/feedScoring')
const { listNeighborhoods, locationFieldsFor, userPoint } = require('../helpers/neighborhoods')
const { fitSeedUsersToViewer } = require('./seed-feed-fit')
const { closeRedis, invalidateFeedCache, isRedisConfigured } = require('../helpers/redis')
const {
    SEED_PASSWORD,
    HEYAB_EMAIL,
    upsertAllSeedUsers,
    clearHeyabOutgoingSwipes,
    seedIncomingLikesToHeyab,
} = require('./seed-data')

/**
 * Drops the API's cached feed for the owner and every seed user, whose feeds the seed just changed.
 * Without REDIS_URL the deployed API keeps serving its cached copy for up to five minutes.
 * @param owner - Owner account.
 * @param seededUsers - Seed user documents.
 * @returns Resolves once every key is cleared.
 */
async function clearSeededFeedCaches(owner, seededUsers) {
    if (!isRedisConfigured()) {
        console.warn(
            'REDIS_URL is not set, so the API feed cache was not cleared. ' +
            'Add the production REDIS_URL to palpal-api/.env, or pull to refresh in the app.'
        )
        return
    }
    const ids = [owner, ...seededUsers].map((user) => String(user._id))
    await Promise.all(ids.map((id) => invalidateFeedCache(id)))
    console.log(`Cleared the cached feed for ${ids.length} account(s).`)
}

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

        const fit = await fitSeedUsersToViewer(heyabUser, seededUsers, listNeighborhoods())
        console.log(`Adjusted ${fit.adjusted} seed user(s) so they pass ${HEYAB_EMAIL}'s feed filters.`)
        if (fit.hiddenByGender) {
            console.log(`${fit.hiddenByGender} seed user(s) stay hidden by ${HEYAB_EMAIL}'s own gender preferences.`)
        }

        await clearSeededFeedCaches(heyabUser, seededUsers)

        const feedCount = await User.aggregate(
            buildFeedPipeline(heyabUser, new Date(), [], { pageSize: seededUsers.length + 1000 })
        )
        console.log(`${HEYAB_EMAIL} feed candidates: ${feedCount.length}`)
    } else {
        console.log(`\nSkipped swipe cleanup: ${HEYAB_EMAIL} not found in the database.`)
    }

    console.log(`Password for all seed accounts: ${SEED_PASSWORD}`)
    console.log('\nLog in as heyabw@gmail.com (or any seed email), then open /feed to swipe.\n')

    await mongoose.disconnect()
    await closeRedis()
}

seedSwipeUsers().catch((error) => {
    console.error(error)
    process.exit(1)
})
