/**
 * @fileoverview MongoDB connection management with a cached connection shared across
 * serverless invocations, plus middleware that ensures a connection per request.
 */

const mongoose = require('mongoose')
const createError = require('http-errors')

const globalCache = globalThis.__padpalMongo || { conn: null, promise: null }
globalThis.__padpalMongo = globalCache

const CONNECT_OPTIONS = {
    // Vercel prefers IPv6 but Atlas shared tiers often only answer on IPv4.
    family: 4,
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: 10,
}

/**
 * Connects once and reuses the connection (and any in-flight attempt).
 * @param uri - MongoDB connection string.
 * @returns The mongoose connection, or null when no URI is configured.
 */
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

/**
 * Creates middleware that connects before handling a request (skipped under tests).
 * @returns Express middleware responding 500 when unconfigured and 503 when the database is unreachable.
 */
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

// Long-lived hosts connect eagerly; on Vercel, ensureMongo connects per request.
if (process.env.NODE_ENV !== 'test' && !process.env.VERCEL) {
    connectMongo().catch((err) => {
        console.log(err.message)
    })
}

module.exports = { connectMongo, ensureMongo, CONNECT_OPTIONS }
