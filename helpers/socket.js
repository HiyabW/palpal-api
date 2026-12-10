const { Server } = require('socket.io')
const { verifyAccessTokenString } = require('./jwtHelper')
const { ACCESS_TOKEN_COOKIE } = require('./authCookies')
const Conversation = require('../models/conversationModels')

let io = null

function parseCookieHeader(cookieHeader) {
    if (!cookieHeader) return {}
    return cookieHeader.split(';').reduce((acc, part) => {
        const [key, ...rest] = part.trim().split('=')
        if (key) acc[key] = decodeURIComponent(rest.join('='))
        return acc
    }, {})
}

function getAccessTokenFromHandshake(socket) {
    const authToken = socket.handshake.auth?.token
    if (authToken) return authToken

    const parsed = parseCookieHeader(socket.handshake.headers?.cookie)
    return parsed[ACCESS_TOKEN_COOKIE] || null
}

function conversationRoom(conversationId) {
    return `conversation:${conversationId}`
}

function initSocket(httpServer, corsOptions) {
    io = new Server(httpServer, {
        cors: corsOptions,
    })

    io.use(async (socket, next) => {
        try {
            const token = getAccessTokenFromHandshake(socket)
            if (!token) {
                return next(new Error('Unauthorized'))
            }

            socket.userId = await verifyAccessTokenString(token)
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

function emitToUser(userId, event, payload) {
    if (!io) return false
    io.to(String(userId)).emit(event, payload)
    return true
}

function emitToRoom(room, event, payload) {
    if (!io) return false
    io.to(room).emit(event, payload)
    return true
}

module.exports = { initSocket, getIO, conversationRoom, emitToUser, emitToRoom }
