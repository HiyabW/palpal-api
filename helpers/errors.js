const crypto = require('crypto')
const createError = require('http-errors')
const logger = require('./logger')

const REQUEST_ID = /^[\w.-]{1,128}$/

function normalizeError(err) {
    if (err == null || typeof err !== 'object') {
        return createError.InternalServerError()
    }

    if (err.type === 'entity.parse.failed') {
        return createError.BadRequest('Invalid JSON')
    }

    if (err.type === 'entity.too.large') {
        return createError.PayloadTooLarge('Request body is too large')
    }

    if (err.name === 'ValidationError' && err.errors) {
        const message = Object.values(err.errors)
            .map((item) => item.message)
            .filter(Boolean)
            .join(', ')
        return createError.BadRequest(message || 'Validation failed')
    }

    if (err.name === 'CastError' || err.name === 'BSONError' || err.name === 'BSONTypeError') {
        return createError.BadRequest('Invalid id')
    }

    if (err.code === 11000) {
        return createError.Conflict('That value is already in use')
    }

    if (
        err.name === 'MongoNetworkError'
        || err.name === 'MongoServerSelectionError'
        || err.name === 'MongooseServerSelectionError'
    ) {
        return createError.ServiceUnavailable()
    }

    if (
        err.name === 'JsonWebTokenError'
        || err.name === 'TokenExpiredError'
        || err.name === 'NotBeforeError'
    ) {
        return createError.Unauthorized()
    }

    if (err.status || err.statusCode) {
        return err
    }

    return err
}

function requestContext(req, res, next) {
    const incoming = req.get('x-request-id')
    const requestId = incoming && REQUEST_ID.test(incoming)
        ? incoming
        : crypto.randomUUID()

    req.id = requestId
    res.setHeader('x-request-id', requestId)
    req.log = logger.child({ requestId })
    next()
}

function requestLogger(req, res, next) {
    const start = process.hrtime.bigint()

    res.on('finish', () => {
        const durationMs = Math.round(Number(process.hrtime.bigint() - start) / 1e6)
        const fields = {
            method: req.method,
            path: req.originalUrl,
            status: res.statusCode,
            durationMs,
        }
        const log = req.log || logger

        if (req.path === '/health') {
            log.debug(fields, 'request')
            return
        }

        if (res.statusCode >= 500) log.error(fields, 'request')
        else if (res.statusCode >= 400) log.warn(fields, 'request')
        else log.info(fields, 'request')
    })

    next()
}

function notFoundHandler(req, res, next) {
    next(createError.NotFound('This route does not exist'))
}

function clientMessage(err, status) {
    if (status >= 500) return 'Internal server error'
    if (err.expose === false) return 'Internal server error'
    return err.message || 'Request failed'
}

function errorHandler(err, req, res, next) {
    if (res.headersSent) {
        next(err)
        return
    }

    const normalized = normalizeError(err)
    const status = normalized.status || normalized.statusCode || 500
    const requestId = req.id || crypto.randomUUID()
    const log = req.log || logger
    const fields = {
        status,
        method: req.method,
        path: req.originalUrl,
        requestId,
    }

    if (status >= 500) {
        log.error({ ...fields, err }, 'request failed')
    } else {
        log.warn({ ...fields, message: normalized.message }, 'request failed')
    }

    res.status(status).json({
        error: {
            status,
            message: clientMessage(normalized, status),
            requestId,
        },
    })
}

module.exports = {
    normalizeError,
    requestContext,
    requestLogger,
    notFoundHandler,
    errorHandler,
}
