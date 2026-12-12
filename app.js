/**
 * @fileoverview Express app: middleware, health and API docs endpoints, route mounting and the
 * JSON error handler. Exported for Vercel (default), api/index.js and tests.
 */
require('./helpers/nodeCompat')
const express = require('express')
const http = require('http')
const morgan = require('morgan')
const createError = require('http-errors')
require('dotenv').config()
const { ensureMongo } = require('./helpers/initMongoDb')
const { verifyAccessToken } = require('./helpers/jwtHelper')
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
const cronRoute = require('./routes/cron')
const { apiLimiter } = require('./helpers/rateLimit')
const { appleAppSiteAssociation } = require('./helpers/appleAppSiteAssociation')
const { captureException } = require('./helpers/analytics')

const BODY_LIMIT = '1mb'
const MONGO_STATES = { 1: 'up', 2: 'connecting' }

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

/**
 * The matched route pattern for error reports, such as `/match/saveMatch` or `/listings/:id`.
 * Express resets `req.baseUrl` once a router exits, so the mount prefix is read from the URL;
 * every router is mounted at a single path segment.
 * @param req - Express request.
 * @returns The pattern, or `unmatched` when no route handled the request.
 */
function routePattern(req) {
    if (!req.route?.path) return 'unmatched'
    const mount = req.originalUrl.split(/[?#]/)[0].split('/')[1]
    return `/${mount}${req.route.path}`
}

/**
 * Wraps a body parser so it skips the Stripe webhook, which needs the raw body.
 * @param parser - Express body-parser middleware.
 * @returns Middleware that runs the parser on every other path.
 */
function unlessStripeWebhook(parser) {
    return (req, res, next) => {
        if (req.path === stripeWebhookPath) return next()
        return parser(req, res, next)
    }
}

app.use(unlessStripeWebhook(express.json({ limit: BODY_LIMIT })))
app.use(unlessStripeWebhook(express.urlencoded({ limit: BODY_LIMIT, extended: true })))

// Register before express.static so an empty dist/index.html cannot shadow the health check.
app.get('/', (req, res) => {
    res.type('text').send('PadPal API')
})

app.get('/health', (req, res) => {
    const mongo = MONGO_STATES[mongoose.connection.readyState] || 'down'
    const ok = mongo === 'up' || process.env.NODE_ENV === 'test'
    res.status(ok ? 200 : 503).json({
        status: ok ? 'ok' : 'degraded',
        mongo,
        redisConfigured: Boolean(process.env.REDIS_URL),
        vercel: Boolean(process.env.VERCEL),
    })
})

app.get('/.well-known/apple-app-site-association', (req, res, next) => {
    const document = appleAppSiteAssociation()
    if (!document) return next(createError.NotFound())
    res.json(document)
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
app.use('/cron', cronRoute)
app.use('/locations', apiLimiter, verifyAccessToken, locationRoute)
app.use('/feed', apiLimiter, verifyAccessToken, feedRoute)
app.use('/match', apiLimiter, verifyAccessToken, matchRoute)
app.use('/chat', apiLimiter, verifyAccessToken, chatRoute)
app.use('/images', apiLimiter, verifyAccessToken, imageRoute)
app.use('/listings', apiLimiter, verifyAccessToken, listingRoute)
app.use('/moderation', apiLimiter, verifyAccessToken, moderationRoute)

app.use((req, res, next) => {
    next(createError.NotFound('This route does not exist'))
})

app.use((err, req, res, _next) => {
    const status = err.status || 500
    if (status >= 500) {
        captureException(err, {
            userId: req.user?._id,
            route: routePattern(req),
            method: req.method,
            status,
        })
    }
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
            ...(status < 500 && typeof err.code === 'string' ? { code: err.code } : {}),
        },
    })
})

const server = http.createServer(app)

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

