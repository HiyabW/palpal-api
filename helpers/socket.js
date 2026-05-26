const { Server } = require('socket.io')
const { verifyAccessTokenString } = require('./jwtHelper')
const { ACCESS_TOKEN_COOKIE } = require('./authCookies')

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
        } catch {
            next(new Error('Unauthorized'))
        }
    })

    io.on('connection', (socket) => {
        socket.join(String(socket.userId))
        console.log(`socket connected: user ${socket.userId}`)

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

module.exports = { initSocket, getIO }
