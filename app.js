require('./helpers/nodeCompat')
const express = require('express')
const http = require('http')
const morgan = require('morgan')
const createError = require('http-errors')
require('dotenv').config()
const { ensureMongo } = require('./helpers/initMongoDb')
const { verifyAccessToken } = require('./helpers/jwtHelper')
const { initSocket } = require('./helpers/socket')
const cors = require('cors')
const cookieParser = require('cookie-parser')

const openApiSpec = require('./docs/openapi')

const mongoose = require('mongoose')
const authRoute = require('./routes/auth')
const feedRoute = require('./routes/feed')
const imageRoute = require('./routes/image')
const matchRoute = require('./routes/match')
const chatRoute = require('./routes/chat')
const listingRoute = require('./routes/listing')
const moderationRoute = require('./routes/moderation')
const locationRoute = require('./routes/locations')
const { apiLimiter } = require('./helpers/rateLimit')

const app = express()
// Vercel / reverse proxies set X-Forwarded-For; required by express-rate-limit.
app.set('trust proxy', 1)
if (process.env.NODE_ENV !== 'test') {
    app.use(morgan('dev'))
}
const corsOptions = {
    origin: true,
    credentials: true,
}
app.use(cors(corsOptions))
app.options('*', cors(corsOptions))
app.use(cookieParser())
// Stripe signs the raw request bytes. Skip JSON parsing on this path.
const stripeWebhookPath = '/auth/stripe/webhook'
app.use(stripeWebhookPath, express.raw({ type: 'application/json' }))
app.use((req, res, next) => {
    if (req.path === stripeWebhookPath) return next()
    return express.json({ limit: '1mb' })(req, res, next)
})
app.use((req, res, next) => {
    if (req.path === stripeWebhookPath) return next()
    return express.urlencoded({ limit: '1mb', extended: true })(req, res, next)
})

// Register before express.static so an empty dist/index.html cannot shadow the health check.
app.get('/', (req, res) => {
    res.type('text').send('PadPal API')
})

app.get('/health', (req, res) => {
    const mongoState = mongoose.connection.readyState
    const mongo =
        mongoState === 1 ? 'up' : mongoState === 2 ? 'connecting' : 'down'
    const ok = mongo === 'up' || process.env.NODE_ENV === 'test'
    res.status(ok ? 200 : 503).json({
        status: ok ? 'ok' : 'degraded',
        mongo,
        redisConfigured: Boolean(process.env.REDIS_URL),
        vercel: Boolean(process.env.VERCEL),
    })
})

if (!process.env.VERCEL) {
    app.use(express.static('dist'))
}

app.get('/api-docs.json', (req, res) => {
    res.json(openApiSpec)
})

// CDN Swagger UI — swagger-ui-express static assets break on Vercel serverless
// (every /api-docs/* path returns the HTML shell instead of CSS/JS).
const swaggerUiHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PadPal API</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.11.0/swagger-ui.css" />
  <style>body { margin: 0; background: #fafafa; }</style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.11.0/swagger-ui-bundle.js" crossorigin></script>
  <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.11.0/swagger-ui-standalone-preset.js" crossorigin></script>
  <script>
    window.ui = SwaggerUIBundle({
      url: '/api-docs.json',
      dom_id: '#swagger-ui',
      presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
      layout: 'StandaloneLayout',
      persistAuthorization: true,
    });
  </script>
</body>
</html>`

app.get(['/api-docs', '/api-docs/'], (req, res) => {
    res.type('html').send(swaggerUiHtml)
})

app.use(ensureMongo())

app.use('/auth', authRoute)
app.use('/locations', apiLimiter, verifyAccessToken, locationRoute)
app.use('/feed', apiLimiter, verifyAccessToken, feedRoute)
app.use('/match', apiLimiter, verifyAccessToken, matchRoute)
app.use('/chat', apiLimiter, verifyAccessToken, chatRoute)
app.use('/images', apiLimiter, verifyAccessToken, imageRoute)
app.use('/listings', apiLimiter, verifyAccessToken, listingRoute)
app.use('/moderation', apiLimiter, verifyAccessToken, moderationRoute)

app.use(async (req, res, next) => {
    next(createError.NotFound('This route does not exist'))
})

app.use((err, req, res, next) => {
    const status = err.status || 500
    if (process.env.NODE_ENV !== 'test') {
        console.error(JSON.stringify({
            message: err.message,
            stack: err.stack,
            status,
            path: req.path,
            method: req.method,
        }))
    }
    const message = status >= 500 ? 'Internal server error' : err.message
    res.status(status)
    res.send({
        error: {
            status,
            message,
        },
    })
})

const server = http.createServer(app)

// Socket.io needs a long-lived Node process. Skip on Vercel serverless.
if (!process.env.VERCEL) {
    initSocket(server, corsOptions)
}

if (require.main === module) {
    const PORT = process.env.PORT || 3007
    server.listen(PORT, () => {
        console.log(`server running on port ${PORT}`)
    })
}

// Vercel Express entry expects a default function/server export from app.js.
// Keep named .app / .server for api/index.js and tests that destructure.
module.exports = app
module.exports.app = app
module.exports.server = server

