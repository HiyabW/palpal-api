const JWT = require('jsonwebtoken')
const createError = require('http-errors')
const { ACCESS_TOKEN_COOKIE } = require('./authCookies')
const { isObjectId } = require('./objectId')
const logger = require('./logger')

const TOKEN_ISSUER = 'localhost:3000'

function signToken(userId, secret) {
    return new Promise((resolve, reject) => {
        try {
            const token = JWT.sign({}, secret, {
                issuer: TOKEN_ISSUER,
                audience: String(userId),
            })
            resolve(token)
        } catch (err) {
            logger.error({ err }, 'failed to sign token')
            reject(createError.InternalServerError())
        }
    })
}

function readAudience(token, secret) {
    const payload = JWT.verify(token, secret)
    if (!payload?.aud || !isObjectId(String(payload.aud))) {
        throw createError.Unauthorized()
    }
    return String(payload.aud)
}

function extractAccessToken(req) {
    const cookieToken = req.cookies?.[ACCESS_TOKEN_COOKIE]
    if (cookieToken) return cookieToken

    const authHeader = req.headers['authorization']
    if (!authHeader) return null

    const bearerToken = authHeader.split(' ')
    return bearerToken[1] || null
}

module.exports = {
    extractAccessToken,
    signAccessToken: (userId) => signToken(userId, process.env.ACCESS_TOKEN_SECRET),
    verifyAccessToken: (req, res, next) => {
        const token = extractAccessToken(req)
        if (!token) return next(createError.Unauthorized())

        try {
            req.user = { _id: readAudience(token, process.env.ACCESS_TOKEN_SECRET) }
            next()
        } catch (err) {
            if (err.status) {
                logger.debug({ err }, 'access token rejected')
                next(err)
                return
            }
            logger.error({ err }, 'access token verification failed')
            next(createError.Unauthorized())
        }
    },
    verifyAccessTokenString: (token) => {
        return new Promise((resolve, reject) => {
            try {
                resolve(readAudience(token, process.env.ACCESS_TOKEN_SECRET))
            } catch (err) {
                reject(err)
            }
        })
    },
    verifyRefreshToken: (refreshToken) => {
        return new Promise((resolve, reject) => {
            try {
                resolve(readAudience(refreshToken, process.env.REFRESH_TOKEN_SECRET))
            } catch (err) {
                logger.debug({ err }, 'refresh token rejected')
                reject(createError.Unauthorized())
            }
        })
    },
    signRefreshToken: (userId) => signToken(userId, process.env.REFRESH_TOKEN_SECRET),
}