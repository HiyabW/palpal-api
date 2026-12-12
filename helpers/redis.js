/**
 * @fileoverview Redis caching for per-user feed and chat payloads (five-minute TTL). Caching is
 * disabled without REDIS_URL, and every operation fails soft so Redis outages never break requests.
 */

const Redis = require('ioredis')

const FEED_CACHE_TTL_SECONDS = 300
const CHAT_CACHE_TTL_SECONDS = 300

let client = null
let warnedMissingUrl = false

/**
 * Returns the shared lazy-connecting Redis client.
 * @returns The client, or null when REDIS_URL is not set.
 */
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

/**
 * Opens a lazy client's connection on first use.
 * @param redis - Redis client.
 * @returns Resolves once connected.
 */
async function ensureConnected(redis) {
    if (redis.status === 'wait') {
        await redis.connect()
    }
}

/**
 * Cache key for a user's feed.
 * @param userId - User id.
 * @returns The key.
 */
function feedCacheKey(userId) {
    return `feed:${userId}`
}

/**
 * Whether a feed payload has no candidates (never cached).
 * @param payload - Feed response payload.
 * @returns True when empty.
 */
function isEmptyFeedPayload(payload) {
    return !payload?.compatibleUsers || Object.keys(payload.compatibleUsers).length === 0
}

/**
 * Reads a user's cached feed, discarding stale empty entries.
 * @param userId - User id.
 * @returns The payload, or null on a miss or error.
 */
async function getCachedFeed(userId) {
    const redis = getRedisClient()
    if (!redis) return null

    try {
        await ensureConnected(redis)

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

/**
 * Caches a user's feed unless it is empty.
 * @param userId - User id.
 * @param payload - Feed response payload.
 * @returns Resolves once written (errors are logged).
 */
async function setCachedFeed(userId, payload) {
    const redis = getRedisClient()
    if (!redis) return

    if (isEmptyFeedPayload(payload)) {
        console.log(`[redis] feed cache SKIP SET empty payload userId=${userId}`)
        return
    }

    try {
        await ensureConnected(redis)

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

/**
 * Drops a user's cached feed.
 * @param userId - User id.
 * @returns Resolves once deleted (errors are logged).
 */
async function invalidateFeedCache(userId) {
    const redis = getRedisClient()
    if (!redis) return

    try {
        await ensureConnected(redis)

        const deleted = await redis.del(feedCacheKey(userId))
        if (deleted) {
            console.log(`[redis] feed cache invalidated userId=${userId}`)
        }
    } catch (err) {
        console.error('[redis] feed cache invalidation failed:', err.message)
    }
}

/**
 * Cache key for a user's chat list.
 * @param userId - User id.
 * @returns The key.
 */
function chatCacheKey(userId) {
    return `chats:${userId}`
}

/**
 * Whether a chats payload has no threads or groups (never cached).
 * @param payload - Chats response payload.
 * @returns True when empty.
 */
function isEmptyChatsPayload(payload) {
    const messageCount = payload?.messages
        ? Object.keys(payload.messages).length
        : 0
    const groupCount = Array.isArray(payload?.groups) ? payload.groups.length : 0
    return messageCount === 0 && groupCount === 0
}

/**
 * Reads a user's cached chat list if it was cached with the same page size.
 * @param userId - User id.
 * @param limit - Messages per thread requested.
 * @returns The payload, or null on a miss, size mismatch or error.
 */
async function getCachedChats(userId, limit) {
    const redis = getRedisClient()
    if (!redis) return null

    try {
        await ensureConnected(redis)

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

/**
 * Caches a user's chat list with its page size unless it is empty.
 * @param userId - User id.
 * @param limit - Messages per thread requested.
 * @param payload - Chats response payload.
 * @returns Resolves once written (errors are logged).
 */
async function setCachedChats(userId, limit, payload) {
    const redis = getRedisClient()
    if (!redis) return

    if (isEmptyChatsPayload(payload)) {
        console.log(`[redis] chat cache SKIP SET empty payload userId=${userId}`)
        return
    }

    try {
        await ensureConnected(redis)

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

/**
 * Drops a user's cached chat list.
 * @param userId - User id.
 * @returns Resolves once deleted (errors are logged).
 */
async function invalidateChatCache(userId) {
    const redis = getRedisClient()
    if (!redis) return

    try {
        await ensureConnected(redis)

        const deleted = await redis.del(chatCacheKey(userId))
        if (deleted) {
            console.log(`[redis] chat cache invalidated userId=${userId}`)
        }
    } catch (err) {
        console.error('[redis] chat cache invalidation failed:', err.message)
    }
}

/**
 * Whether caching is configured for this process.
 * @returns True when REDIS_URL is set.
 */
function isRedisConfigured() {
    return Boolean(process.env.REDIS_URL)
}

/**
 * Closes the shared client so short-lived scripts can exit.
 * @returns Resolves once the connection is closed.
 */
async function closeRedis() {
    if (!client) return
    const closing = client
    client = null
    try {
        await closing.quit()
    } catch {
        closing.disconnect()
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
    isRedisConfigured,
    closeRedis,
}
