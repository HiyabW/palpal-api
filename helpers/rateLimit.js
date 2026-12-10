const rateLimit = require('express-rate-limit')

const isTest = process.env.NODE_ENV === 'test'

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: isTest ? 1000 : 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: {
            status: 429,
            message: 'Too many attempts, please try again in 15 minutes.',
        },
    },
})

const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: isTest ? 5000 : 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: {
            status: 429,
            message: 'Too many requests, please try again later.',
        },
    },
})

const phoneVerifyLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: isTest ? 1000 : 8,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: {
            status: 429,
            message: 'Too many verification attempts. Try again in 15 minutes.',
        },
    },
})

module.exports = {
    apiLimiter,
    authLimiter,
    phoneVerifyLimiter,
}
