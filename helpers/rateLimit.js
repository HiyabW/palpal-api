/**
 * @fileoverview Rate limiters for sign-in, phone verification and the general API.
 * Limits are raised under tests so suites can make many requests.
 */
const rateLimit = require('express-rate-limit')

const isTest = process.env.NODE_ENV === 'test'

const WINDOW_MS = 15 * 60 * 1000

/**
 * Creates a 15-minute rate limiter that responds with the API's error shape.
 * @param {number} max - Requests allowed per window in production.
 * @param {number} testMax - Requests allowed per window under tests.
 * @param {string} message - Error message for the 429 response.
 * @returns {import('express').RequestHandler} The limiter middleware.
 */
function createLimiter(max, testMax, message) {
    return rateLimit({
        windowMs: WINDOW_MS,
        max: isTest ? testMax : max,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: { status: 429, message } },
    })
}

const authLimiter = createLimiter(5, 1000, 'Too many attempts, please try again in 15 minutes.')
const apiLimiter = createLimiter(300, 5000, 'Too many requests, please try again later.')
const phoneVerifyLimiter = createLimiter(
    8,
    1000,
    'Too many verification attempts. Try again in 15 minutes.'
)

module.exports = {
    apiLimiter,
    authLimiter,
    phoneVerifyLimiter,
}
