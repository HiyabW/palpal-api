const { Server } = require('socket.io')
const { createAdapter } = require('@socket.io/redis-adapter')
const { Emitter } = require('@socket.io/redis-emitter')
const Redis = require('ioredis')
const { verifyAccessTokenString, verifySocketToken } = require('./jwtHelper')
const { ACCESS_TOKEN_COOKIE } = require('./authCookies')
const Conversation = require('../models/conversationModels')

let io = null
let emitter = null
let emitterClient = null

function parseCookieHeader(cookieHeader) {
    if (!cookieHeader) return {}
    return cookieHeader.split(';').reduce((acc, part) => {
        const [key, ...rest] = part.trim().split('=')
        if (key) acc[key] = decodeURIComponent(rest.join('='))
        return acc
    }, {})
}

async function authenticateHandshake(socket) {
    const authToken = socket.handshake.auth?.token
    if (authToken) return verifySocketToken(authToken)

    const parsed = parseCookieHeader(socket.handshake.headers?.cookie)
    const cookieToken = parsed[ACCESS_TOKEN_COOKIE]
    if (!cookieToken) throw new Error('Unauthorized')
    return verifyAccessTokenString(cookieToken)
}

function createRedisClient() {
    return new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null })
}

function conversationRoom(conversationId) {
    return `conversation:${conversationId}`
}

function initSocket(httpServer, corsOptions) {
    io = new Server(httpServer, {
        cors: corsOptions,
    })

    // Vercel functions publish through Redis (see emitToUser); the adapter delivers them here.
    if (process.env.REDIS_URL) {
        const pubClient = createRedisClient()
        io.adapter(createAdapter(pubClient, pubClient.duplicate()))
    }

    io.use(async (socket, next) => {
        try {
            socket.userId = await authenticateHandshake(socket)
            next()
        } catch {
            next(new Error('Unauthorized'))
        }
    })

    io.on('connection', (socket) => {
        socket.join(String(socket.userId))
        console.log(`socket connected: user ${socket.userId}`)

        socket.on('join_conversation', async (conversationId, ack) => {
            try {
                if (!conversationId) {
                    if (typeof ack === 'function') ack({ ok: false, error: 'conversationId required' })
                    return
                }

                const conversation = await Conversation.findById(conversationId)
                if (!conversation) {
                    if (typeof ack === 'function') ack({ ok: false, error: 'Not found' })
                    return
                }

                const isParticipant = conversation.participants.some(
                    (id) => String(id) === String(socket.userId)
                )
                if (!isParticipant) {
                    if (typeof ack === 'function') ack({ ok: false, error: 'Forbidden' })
                    return
                }

                socket.join(conversationRoom(conversationId))
                if (typeof ack === 'function') ack({ ok: true })
            } catch (err) {
                if (typeof ack === 'function') ack({ ok: false, error: err.message })
            }
        })

        socket.on('leave_conversation', (conversationId) => {
            if (conversationId) {
                socket.leave(conversationRoom(conversationId))
            }
        })

        socket.on('disconnect', () => {
            console.log(`socket disconnected: user ${socket.userId}`)
        })
    })

    return io
}

function getIO() {
    if (!io) {
        throw new Error('Socket.io has not been initialized')
    }
    return io
}

function getBroadcaster() {
    if (io) return io
    if (!process.env.REDIS_URL) return null
    if (!emitter) {
        emitterClient = createRedisClient()
        emitterClient.on('error', (err) => console.error('[socket] redis emitter error:', err.message))
        emitter = new Emitter(emitterClient)
    }
    return emitter
}

// Serverless functions can freeze once the response is sent. Redis replies in order,
// so a PING answered on the emitter connection means every earlier publish went out.
async function flushEmits() {
    if (!emitterClient) return
    try {
        await emitterClient.ping()
    } catch (err) {
        console.error('[socket] flush failed:', err.message)
    }
}

function emitToRoom(room, event, payload) {
    const broadcaster = getBroadcaster()
    if (!broadcaster) return false
    broadcaster.to(String(room)).emit(event, payload)
    return true
}

function emitToUser(userId, event, payload) {
    return emitToRoom(String(userId), event, payload)
}

module.exports = { initSocket, getIO, conversationRoom, emitToUser, emitToRoom, flushEmits }
