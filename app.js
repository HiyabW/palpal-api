const express = require('express')
const http = require('http')
const createError = require('http-errors')
const mongoose = require('mongoose')
require('dotenv').config()
require('./helpers/initMongoDb')
const { verifyAccessToken } = require('./helpers/jwtHelper')
const { initSocket, closeSocket } = require('./helpers/socket')
const { closeRedis } = require('./helpers/redis')
const logger = require('./helpers/logger')
const {
    requestContext,
    requestLogger,
    notFoundHandler,
    errorHandler,
} = require('./helpers/errors')
const cors = require('cors')
const cookieParser = require('cookie-parser')


const swaggerUi = require('swagger-ui-express')
const openApiSpec = require('./docs/openapi')

const authRoute = require('./routes/auth')
const feedRoute = require('./routes/feed')
const imageRoute = require('./routes/image')
const matchRoute = require('./routes/match')
const chatRoute = require('./routes/chat')
const listingRoute = require('./routes/listing')

const app = express()
app.disable('x-powered-by')
if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1)
}
app.use(requestContext)
app.use(requestLogger)
app.use(express.static('dist'))
const corsOptions = {
    origin: true,
    credentials: true
}
app.use(cors(corsOptions))
app.options('*', cors(corsOptions))
app.use(cookieParser())
app.use(express.json({ limit: "1mb" }))
app.use(express.urlencoded({ limit: "1mb", extended: true }))

app.get('/', (req, res) => {
    res.send('PadPal API')
})

app.get('/health', (req, res) => {
    const mongoUp = mongoose.connection.readyState === 1
    res.status(mongoUp ? 200 : 503).json({
        status: mongoUp ? 'ok' : 'degraded',
        mongo: mongoUp ? 'up' : 'down',
    })
})

app.get('/api-docs.json', (req, res) => {
    res.json(openApiSpec)
})
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, {
    customSiteTitle: 'PadPal API',
    swaggerOptions: {
        persistAuthorization: true,
    },
}))


app.use('/auth', authRoute)
app.use('/feed', verifyAccessToken, feedRoute)
app.use('/match', verifyAccessToken, matchRoute)
app.use('/chat', verifyAccessToken, chatRoute)
app.use('/images', verifyAccessToken, imageRoute)
app.use('/listings', verifyAccessToken, listingRoute)

app.use(notFoundHandler)
app.use(errorHandler)

const PORT = process.env.PORT || 3007

const server = http.createServer(app)
initSocket(server, corsOptions)

server.listen(PORT, () => {
    logger.info({ port: Number(PORT) }, 'server listening')
})

let shuttingDown = false

function shutdown(signal, code = 0) {
    if (shuttingDown) return
    shuttingDown = true
    logger.info({ signal }, 'shutting down')

    const force = setTimeout(() => {
        logger.error('forced shutdown')
        process.exit(1)
    }, 10000)
    force.unref()

    server.close(async () => {
        try {
            await closeSocket()
            await closeRedis()
            await mongoose.connection.close()
        } catch (err) {
            logger.error({ err }, 'shutdown cleanup failed')
        }
        clearTimeout(force)
        process.exit(code)
    })
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('uncaughtException', (err) => {
    logger.error({ err }, 'uncaught exception')
    shutdown('uncaughtException', 1)
})
process.on('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : createError(500, String(reason))
    logger.error({ err }, 'unhandled rejection')
})
