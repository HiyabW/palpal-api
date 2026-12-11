require('dotenv').config()

const mongoose = require('mongoose')
const { ensureNeighborhoodsSeeded } = require('../helpers/neighborhoods')

async function seedLocations() {
    if (!process.env.MONGODB_URI) {
        console.error('MONGODB_URI is not set. Add it to palpal-api/.env before running this script.')
        process.exit(1)
    }

    console.log('Connecting to MongoDB...')
    await mongoose.connect(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 5000,
    })

    const neighborhoods = await ensureNeighborhoodsSeeded({ force: true })
    const byMetro = neighborhoods.reduce((acc, neighborhood) => {
        acc[neighborhood.metro] = (acc[neighborhood.metro] || 0) + 1
        return acc
    }, {})
    console.log(
        `Upserted ${neighborhoods.length} neighborhood options:`,
        byMetro
    )
    console.log('Clients can load them from GET /locations/neighborhoods')

    await mongoose.disconnect()
}

seedLocations().catch((error) => {
    console.error(error)
    process.exit(1)
})
