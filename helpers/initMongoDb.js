const mongoose = require('mongoose')
const createError = require('http-errors')

const globalCache = globalThis.__padpalMongo || { conn: null, promise: null }
globalThis.__padpalMongo = globalCache

const CONNECT_OPTIONS = {
    // Vercel serverless prefers IPv6; Atlas free/shared often only answers on IPv4,
    // which surfaces as "connection timed out" / findOne buffering timeouts.
    family: 4,
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: 10,
}

async function connectMongo(uri = process.env.MONGODB_URI) {
    if (!uri) {
        console.log('[mongo] MONGODB_URI not set — skipping connect')
        return null
    }

    if (globalCache.conn && mongoose.connection.readyState === 1) {
        return globalCache.conn
    }

    if (!globalCache.promise) {
        mongoose.set('strictQuery', true)
        globalCache.promise = mongoose
            .connect(uri, CONNECT_OPTIONS)
            .then((m) => {
                console.log('mongodb connected.')
                globalCache.conn = m.connection
                return m.connection
            })
            .catch((err) => {
                globalCache.promise = null
                globalCache.conn = null
                throw err
            })
    }

    return globalCache.promise
}

function ensureMongo() {
    return async function ensureMongoMiddleware(req, res, next) {
        if (process.env.NODE_ENV === 'test') return next()
        if (!process.env.MONGODB_URI) {
            return next(createError(500, 'Database not configured'))
        }
        try {
            await connectMongo()
            return next()
        } catch (err) {
            console.error('[mongo] connect failed:', err.message)
            return next(createError(503, 'Database unavailable'))
        }
    }
}

mongoose.connection.on('connected', () => {
    console.log('mongoose connected')
})

mongoose.connection.on('error', (err) => {
    console.log(err.message)
})

mongoose.connection.on('disconnected', () => {
    console.log('mongoose disconnected')
    globalCache.conn = null
})

// Eager connect on long-lived hosts (Render/local). On Vercel, ensureMongo awaits.
if (process.env.NODE_ENV !== 'test' && !process.env.VERCEL) {
    connectMongo().catch((err) => {
        console.log(err.message)
    })
}

module.exports = { connectMongo, ensureMongo, CONNECT_OPTIONS }
