require('./helpers/nodeCompat')
require('dotenv').config()
const http = require('http')
const mongoose = require('mongoose')
const { connectMongo } = require('./helpers/initMongoDb')
const { initSocket } = require('./helpers/socket')

const corsOptions = {
    origin: true,
    credentials: true,
}

const server = http.createServer((req, res) => {
    if (req.url === '/health') {
        const ok = mongoose.connection.readyState === 1
        res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok }))
        return
    }
    res.writeHead(404)
    res.end()
})

initSocket(server, corsOptions)

connectMongo().catch((err) => {
    console.error('[socket-server] mongo connect failed:', err.message)
})

const PORT = process.env.PORT || 3008
server.listen(PORT, () => {
    console.log(`socket server running on port ${PORT}`)
})
