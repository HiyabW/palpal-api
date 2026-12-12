const Ably = require('ably')

const SUBSCRIBER_TOKEN_TTL_MS = 60 * 60 * 1000

let client = null

function getAbly() {
    if (!process.env.ABLY_API_KEY) return null
    if (!client) client = new Ably.Rest({ key: process.env.ABLY_API_KEY })
    return client
}

function userChannel(userId) {
    return `user:${String(userId)}`
}

// Awaited so the publish finishes before a Vercel function returns and freezes.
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
