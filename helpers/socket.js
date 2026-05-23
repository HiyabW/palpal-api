const { Server } = require('socket.io')
const { verifyAccessTokenString } = require('./jwtHelper')

let io = null

function initSocket(httpServer, corsOptions) {
    io = new Server(httpServer, {
        cors: corsOptions,
    })

    io.use(async (socket, next) => {
        try {
            const token = socket.handshake.auth?.token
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
