const mongoose = require('mongoose')

async function connectMongo(uri = process.env.MONGODB_URI) {
    if (!uri) {
        console.log('[mongo] MONGODB_URI not set — skipping connect')
        return null
    }

    mongoose.set('strictQuery', true)
    await mongoose.connect(uri)
    console.log('mongodb connected.')
    return mongoose.connection
}

mongoose.connection.on('connected', () => {
    console.log('mongoose connected')
})

mongoose.connection.on('error', (err) => {
    console.log(err.message)
})

mongoose.connection.on('disconnected', () => {
    console.log('mongoose disconnected')
})

if (process.env.NODE_ENV !== 'test') {
    connectMongo().catch((err) => {
        console.log(err.message)
    })
}

module.exports = { connectMongo }
