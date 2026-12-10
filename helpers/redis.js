const Redis = require('ioredis')
const logger = require('./logger')

const FEED_CACHE_TTL_SECONDS = 300
const CHAT_CACHE_TTL_SECONDS = 300

let client = null
let warnedMissingUrl = false

function getRedisClient() {
    if (!process.env.REDIS_URL) {
        if (!warnedMissingUrl) {
            logger.warn('REDIS_URL not set — caching disabled')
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
            logger.warn({ err }, 'redis connection error')
        })

        client.on('connect', () => {
            logger.info('redis connected')
        })
    }

    return client
}

function feedCacheKey(userId) {
    return `feed:${userId}`
}

function isEmptyFeedPayload(payload) {
    return !payload?.compatibleUsers || Object.keys(payload.compatibleUsers).length === 0
}

async function getCachedFeed(userId) {
    const redis = getRedisClient()
    if (!redis) return null

    try {
        if (redis.status === 'wait') {
            await redis.connect()
        }

        const key = feedCacheKey(userId)
        const cached = await redis.get(key)
        if (!cached) return null

        const payload = JSON.parse(cached)
        if (isEmptyFeedPayload(payload)) {
            await redis.del(key)
            logger.debug({ userId }, 'feed cache stale empty discarded')
            return null
        }

        logger.debug({ userId }, 'feed cache hit')
        return payload
    } catch (err) {
        logger.warn({ err, userId }, 'feed cache read failed')
        return null
    }
}

async function setCachedFeed(userId, payload) {
    const redis = getRedisClient()
    if (!redis) return

    if (isEmptyFeedPayload(payload)) {
        logger.debug({ userId }, 'feed cache skip set empty payload')
        return
    }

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
        logger.debug({ userId, ttl: FEED_CACHE_TTL_SECONDS }, 'feed cache set')
    } catch (err) {
        logger.warn({ err, userId }, 'feed cache write failed')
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
            logger.debug({ userId }, 'feed cache invalidated')
        }
    } catch (err) {
        logger.warn({ err, userId }, 'feed cache invalidation failed')
    }
}

function chatCacheKey(userId) {
    return `chats:${userId}`
}

async function getCachedChats(userId, limit) {
    const redis = getRedisClient()
    if (!redis) return null

    try {
        if (redis.status === 'wait') {
            await redis.connect()
        }

        const cached = await redis.get(chatCacheKey(userId))
        if (!cached) return null

        const parsed = JSON.parse(cached)
        if (parsed.limit !== limit) return null

        logger.debug({ userId }, 'chat cache hit')
        return parsed.data
    } catch (err) {
        logger.warn({ err, userId }, 'chat cache read failed')
        return null
    }
}

async function setCachedChats(userId, limit, payload) {
    const redis = getRedisClient()
    if (!redis) return

    try {
        if (redis.status === 'wait') {
            await redis.connect()
        }

        await redis.set(
            chatCacheKey(userId),
            JSON.stringify({ limit, data: payload }),
            'EX',
            CHAT_CACHE_TTL_SECONDS
        )
        logger.debug({ userId, ttl: CHAT_CACHE_TTL_SECONDS }, 'chat cache set')
    } catch (err) {
        logger.warn({ err, userId }, 'chat cache write failed')
    }
}

async function invalidateChatCache(userId) {
    const redis = getRedisClient()
    if (!redis) return

    try {
        if (redis.status === 'wait') {
            await redis.connect()
        }

        const deleted = await redis.del(chatCacheKey(userId))
        if (deleted) {
            logger.debug({ userId }, 'chat cache invalidated')
        }
    } catch (err) {
        logger.warn({ err, userId }, 'chat cache invalidation failed')
    }
}

async function closeRedis() {
    if (!client) return

    const current = client
    client = null

    try {
        await current.quit()
    } catch (err) {
        logger.warn({ err }, 'redis quit failed')
        current.disconnect()
    }
}

module.exports = {
    FEED_CACHE_TTL_SECONDS,
    CHAT_CACHE_TTL_SECONDS,
    closeRedis,
    feedCacheKey,
    chatCacheKey,
    isEmptyFeedPayload,
    getCachedFeed,
    setCachedFeed,
    invalidateFeedCache,
    getCachedChats,
    setCachedChats,
    invalidateChatCache,
}
