require('dotenv').config()

const mongoose = require('mongoose')
const User = require('../models/userModels')
const { generateDefaultBio } = require('../helpers/defaultBio')

const apply = process.argv.includes('--apply')

async function backfillDefaultBios() {
    if (!process.env.MONGODB_URI) {
        console.error('MONGODB_URI is not set. Add it to palpal-api/.env before running this script.')
        process.exit(1)
    }

    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 })

    const users = await User.find({
        isOnboarded: true,
        $or: [{ bio: { $exists: false } }, { bio: null }, { bio: { $regex: /^\s*$/ } }],
    }).lean()

    console.log(`${users.length} onboarded users have an empty bio.`)

    for (const user of users) {
        const bio = generateDefaultBio(user)
        console.log(`${user.username || user._id}: ${bio}`)
        if (apply) {
            await User.updateOne(
                { _id: user._id, $or: [{ bio: { $exists: false } }, { bio: null }, { bio: { $regex: /^\s*$/ } }] },
                { $set: { bio, bioGenerated: true } },
                { timestamps: false }
            )
        }
    }

    console.log(apply ? 'Bios written.' : 'Dry run. Re-run with --apply to write these bios.')
    await mongoose.disconnect()
}

backfillDefaultBios().catch((error) => {
    console.error(error)
    process.exit(1)
})
