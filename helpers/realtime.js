/**
 * @fileoverview Ably publishing for per-user realtime events and subscriber token issuing.
 */

const Ably = require('ably')

/**
 * Lifetime of tokens issued to clients.
 */
const SUBSCRIBER_TOKEN_TTL_MS = 60 * 60 * 1000

let client = null

/**
 * Returns the shared Ably REST client.
 * @returns The client, or null when ABLY_API_KEY is not set.
 */
function getAbly() {
    if (!process.env.ABLY_API_KEY) return null
    if (!client) client = new Ably.Rest({ key: process.env.ABLY_API_KEY })
    return client
}

/**
 * Name of a user's private channel.
 * @param userId - User id.
 * @returns The channel name, `user:<id>`.
 */
function userChannel(userId) {
    return `user:${String(userId)}`
}

/**
 * Publishes an event to a user's channel. Awaited by callers so the publish finishes before a
 * Vercel function returns and freezes.
 * @param userId - Recipient user id.
 * @param event - Event name, such as `new_message`.
 * @param payload - Event data.
 * @returns True when published, false when Ably is not configured or the publish failed.
 */
async function emitToUser(userId, event, payload) {
    const ably = getAbly()
    if (!ably) return false
    try {
        await ably.channels.get(userChannel(userId)).publish(event, payload)
        return true
    } catch (err) {
        console.error(`[realtime] publish ${event} failed:`, err.message)
        return false
    }
}

/**
 * Creates a token request that lets a client subscribe to its own channel only.
 * @param userId - Signed-in user id.
 * @returns The token request, or null when Ably is not configured.
 */
async function createSubscriberTokenRequest(userId) {
    const ably = getAbly()
    if (!ably) return null
    return ably.auth.createTokenRequest({
        clientId: String(userId),
        capability: { [userChannel(userId)]: ['subscribe'] },
        ttl: SUBSCRIBER_TOKEN_TTL_MS,
    })
}

module.exports = { emitToUser, createSubscriberTokenRequest, userChannel }
