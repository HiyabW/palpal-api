/**
 * @fileoverview JWT signing and verification for access and refresh tokens, plus the
 * `verifyAccessToken` middleware that sets `req.user._id` from the token audience.
 */
const JWT = require('jsonwebtoken')
const createError = require('http-errors')
const { ACCESS_TOKEN_COOKIE } = require('./authCookies')

const TOKEN_ISSUER = 'localhost:3000'

/**
 * Reads the access token from the auth cookie or an `Authorization: Bearer` header.
 * @param {import('express').Request} req - Express request.
 * @returns {string|null} The token, or null when none was sent.
 */
function extractAccessToken(req) {
    const cookieToken = req.cookies?.[ACCESS_TOKEN_COOKIE]
    if (cookieToken) return cookieToken

    const authHeader = req.headers['authorization']
    if (!authHeader) return null

    const bearerToken = authHeader.split(' ')
    return bearerToken[1] || null
}

/**
 * Verifies an access token and sets `req.user`, or passes a 401 to `next`.
 * @param {string} token - Access token.
 * @param {import('express').Request} req - Express request.
 * @param {import('express').NextFunction} next - Express next callback.
 */
function verifyTokenAndAttachUser(token, req, next) {
    JWT.verify(token, process.env.ACCESS_TOKEN_SECRET, (err, payload) => {
        if (err) {
            const message = err.name === 'JsonWebTokenError' ? 'Unauthorized' : err.message
            return next(createError.Unauthorized(message))
        }
        req.user = { _id: payload.aud }
        next()
    })
}

/**
 * Signs a token whose audience is the user id.
 * @param {string} userId - User id.
 * @param {string} secret - Signing secret.
 * @returns {Promise<string>} The signed token.
 */
function signToken(userId, secret) {
    return new Promise((resolve, reject) => {
        JWT.sign({}, secret, { issuer: TOKEN_ISSUER, audience: userId }, (err, token) => {
            if (err) return reject(createError.InternalServerError())
            resolve(token)
        })
    })
}

/**
 * Signs an access token for a user.
 * @param {string} userId - User id.
 * @returns {Promise<string>} The signed access token.
 */
function signAccessToken(userId) {
    return signToken(userId, process.env.ACCESS_TOKEN_SECRET)
}

/**
 * Signs a refresh token for a user.
 * @param {string} userId - User id.
 * @returns {Promise<string>} The signed refresh token.
 */
function signRefreshToken(userId) {
    return signToken(userId, process.env.REFRESH_TOKEN_SECRET)
}

/**
 * Express middleware that requires a valid access token and sets `req.user._id`.
 * @param {import('express').Request} req - Express request.
 * @param {import('express').Response} res - Express response.
 * @param {import('express').NextFunction} next - Express next callback.
 * @returns {void}
 */
function verifyAccessToken(req, res, next) {
    const token = extractAccessToken(req)
    if (!token) return next(createError.Unauthorized())
    verifyTokenAndAttachUser(token, req, next)
}

/**
 * Verifies an access token outside Express.
 * @param {string} token - Access token.
 * @returns {Promise<string>} The user id from the token audience.
 */
function verifyAccessTokenString(token) {
    return new Promise((resolve, reject) => {
        JWT.verify(token, process.env.ACCESS_TOKEN_SECRET, (err, payload) => {
            if (err) return reject(err)
            resolve(payload.aud)
        })
    })
}

/**
 * Verifies a refresh token.
 * @param {string} refreshToken - Refresh token.
 * @returns {Promise<string>} The user id from the token audience.
 */
function verifyRefreshToken(refreshToken) {
    return new Promise((resolve, reject) => {
        JWT.verify(refreshToken, process.env.REFRESH_TOKEN_SECRET, (err, payload) => {
            if (err) return reject(createError.Unauthorized())
            resolve(payload.aud)
        })
    })
}

module.exports = {
    extractAccessToken,
    signAccessToken,
    verifyAccessToken,
    verifyAccessTokenString,
    verifyRefreshToken,
    signRefreshToken,
}
