const Redis = require('ioredis')

const FEED_CACHE_TTL_SECONDS = 300
const CHAT_CACHE_TTL_SECONDS = 300

let client = null
let warnedMissingUrl = false

function getRedisClient() {
    if (!process.env.REDIS_URL) {
        if (!warnedMissingUrl) {
            console.log('[redis] REDIS_URL not set — caching disabled')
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
            console.log(`[redis] feed cache STALE EMPTY discarded userId=${userId}`)
            return null
        }

        console.log(`[redis] feed cache HIT userId=${userId}`)
        return payload
    } catch (err) {
        console.error('[redis] feed cache read failed:', err.message)
        return null
    }
}

async function setCachedFeed(userId, payload) {
    const redis = getRedisClient()
    if (!redis) return

    if (isEmptyFeedPayload(payload)) {
        console.log(`[redis] feed cache SKIP SET empty payload userId=${userId}`)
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

function chatCacheKey(userId) {
    return `chats:${userId}`
}

function isEmptyChatsPayload(payload) {
    const messageCount = payload?.messages
        ? Object.keys(payload.messages).length
        : 0
    const groupCount = Array.isArray(payload?.groups) ? payload.groups.length : 0
    return messageCount === 0 && groupCount === 0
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

        if (isEmptyChatsPayload(parsed.data)) {
            await redis.del(chatCacheKey(userId))
            console.log(`[redis] chat cache STALE EMPTY discarded userId=${userId}`)
            return null
        }

        console.log(`[redis] chat cache HIT userId=${userId}`)
        return parsed.data
    } catch (err) {
        console.error('[redis] chat cache read failed:', err.message)
        return null
    }
}

async function setCachedChats(userId, limit, payload) {
    const redis = getRedisClient()
    if (!redis) return

    if (isEmptyChatsPayload(payload)) {
        console.log(`[redis] chat cache SKIP SET empty payload userId=${userId}`)
        return
    }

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
        console.log(`[redis] chat cache SET userId=${userId} ttl=${CHAT_CACHE_TTL_SECONDS}s`)
    } catch (err) {
        console.error('[redis] chat cache write failed:', err.message)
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
            console.log(`[redis] chat cache invalidated userId=${userId}`)
        }
    } catch (err) {
        console.error('[redis] chat cache invalidation failed:', err.message)
    }
}

module.exports = {
    FEED_CACHE_TTL_SECONDS,
    CHAT_CACHE_TTL_SECONDS,
    feedCacheKey,
    chatCacheKey,
    isEmptyFeedPayload,
    isEmptyChatsPayload,
    getCachedFeed,
    setCachedFeed,
    invalidateFeedCache,
    getCachedChats,
    setCachedChats,
    invalidateChatCache,
}
