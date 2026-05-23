const Redis = require('ioredis')

const FEED_CACHE_TTL_SECONDS = 300

let client = null
let warnedMissingUrl = false

function getRedisClient() {
    if (!process.env.REDIS_URL) {
        if (!warnedMissingUrl) {
            console.log('[redis] REDIS_URL not set — feed caching disabled')
            warnedMissingUrl = true
        }
        return null
    }

    if (!client) {
        client = new Redis(process.env.REDIS_URL, {
            maxRetriesPerRequest: 1,
            enableReadyCheck: true,
            lazyConnect: true,
        })

        client.on('error', (err) => {
            console.error('[redis] connection error:', err.message)
        })

        client.on('connect', () => {
            console.log('[redis] connected')
        })
    }

    return client
}

function feedCacheKey(userId) {
    return `feed:${userId}`
}

async function getCachedFeed(userId) {
    const redis = getRedisClient()
    if (!redis) return null

    try {
        if (redis.status === 'wait') {
            await redis.connect()
        }

        const cached = await redis.get(feedCacheKey(userId))
        if (!cached) return null

        console.log(`[redis] feed cache HIT userId=${userId}`)
        return JSON.parse(cached)
    } catch (err) {
        console.error('[redis] feed cache read failed:', err.message)
        return null
    }
}

async function setCachedFeed(userId, payload) {
    const redis = getRedisClient()
    if (!redis) return

    try {
        if (redis.status === 'wait') {
            await redis.connect()
        }

        await redis.set(
            feedCacheKey(userId),
            JSON.stringify(payload),
            'EX',
            FEED_CACHE_TTL_SECONDS
        )
        console.log(`[redis] feed cache SET userId=${userId} ttl=${FEED_CACHE_TTL_SECONDS}s`)
    } catch (err) {
        console.error('[redis] feed cache write failed:', err.message)
    }
}

async function invalidateFeedCache(userId) {
    const redis = getRedisClient()
    if (!redis) return

    try {
        if (redis.status === 'wait') {
            await redis.connect()
        }

        const deleted = await redis.del(feedCacheKey(userId))
        if (deleted) {
            console.log(`[redis] feed cache invalidated userId=${userId}`)
        }
    } catch (err) {
        console.error('[redis] feed cache invalidation failed:', err.message)
    }
}

module.exports = {
    FEED_CACHE_TTL_SECONDS,
    feedCacheKey,
    getCachedFeed,
    setCachedFeed,
    invalidateFeedCache,
}
