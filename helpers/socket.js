const { Server } = require('socket.io')
const { verifyAccessTokenString } = require('./jwtHelper')
const { ACCESS_TOKEN_COOKIE } = require('./authCookies')
const logger = require('./logger')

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
        } catch (err) {
            logger.debug({ err }, 'socket authentication failed')
            next(new Error('Unauthorized'))
        }
    })

    io.engine.on('connection_error', (err) => {
        logger.warn({ code: err.code, message: err.message }, 'socket connection error')
    })

    io.on('connection', (socket) => {
        socket.join(String(socket.userId))
        logger.info({ userId: socket.userId }, 'socket connected')

        socket.on('error', (err) => {
            logger.warn({ err, userId: socket.userId }, 'socket error')
        })

        socket.on('disconnect', (reason) => {
            logger.info({ userId: socket.userId, reason }, 'socket disconnected')
        })
    })

    return io
}

function closeSocket() {
    if (!io) return Promise.resolve()

    const current = io
    io = null
    return new Promise((resolve) => {
        current.close(() => resolve())
    })
}

function getIO() {
    if (!io) {
        throw new Error('Socket.io has not been initialized')
    }
    return io
}

module.exports = { initSocket, getIO, closeSocket }
