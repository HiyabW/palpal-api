const JWT = require('jsonwebtoken')
const createError = require('http-errors')
const { ACCESS_TOKEN_COOKIE } = require('./authCookies')

function extractAccessToken(req) {
    const cookieToken = req.cookies?.[ACCESS_TOKEN_COOKIE]
    if (cookieToken) return cookieToken

    const authHeader = req.headers['authorization']
    if (!authHeader) return null

    const bearerToken = authHeader.split(' ')
    return bearerToken[1] || null
}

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

const SOCKET_TOKEN_TTL = '2m'
const SOCKET_TOKEN_SUBJECT = 'socket'

module.exports = {
    extractAccessToken,
    signSocketToken: (userId) => JWT.sign(
        {},
        process.env.ACCESS_TOKEN_SECRET,
        { audience: String(userId), subject: SOCKET_TOKEN_SUBJECT, expiresIn: SOCKET_TOKEN_TTL }
    ),
    verifySocketToken: (token) => new Promise((resolve, reject) => {
        JWT.verify(
            token,
            process.env.ACCESS_TOKEN_SECRET,
            { subject: SOCKET_TOKEN_SUBJECT },
            (err, payload) => (err ? reject(err) : resolve(payload.aud))
        )
    }),
    signAccessToken: (userId) => {
        return new Promise((resolve, reject) => {
            const payload = {}
            const secret = process.env.ACCESS_TOKEN_SECRET
            const options = {
                issuer: "localhost:3000",
                audience: userId
            }
            /* ^Change iss to padpal.com or whatever we decide to change to when deploying */
            JWT.sign(payload, secret, options, (err, token) => {
                if (err) {
                    reject(createError.InternalServerError())
                }
                resolve(token)
            })
        })
    },
    verifyAccessToken: (req, res, next) => {
        const token = extractAccessToken(req)
        if (!token) return next(createError.Unauthorized())
        verifyTokenAndAttachUser(token, req, next)
    },
    verifyAccessTokenString: (token) => {
        return new Promise((resolve, reject) => {
            JWT.verify(token, process.env.ACCESS_TOKEN_SECRET, (err, payload) => {
                if (err) {
                    return reject(err)
                }
                resolve(payload.aud)
            })
        })
    },
    verifyRefreshToken: (refreshToken) => {
        return new Promise((resolve, reject) => {
            JWT.verify(refreshToken, process.env.REFRESH_TOKEN_SECRET, (err, payload) => {
                if (err) {
                    return reject(createError.Unauthorized)
                }
                const userId = payload.aud
                resolve(userId)
            })
        })
    },
    signRefreshToken: (userId) => {
        return new Promise((resolve, reject) => {
            const payload = {}
            const secret = process.env.REFRESH_TOKEN_SECRET
            const options = {
                issuer: "localhost:3000",
                audience: userId
            }
            /* ^Change iss to padpal.com or whatever we decide to change to when deploying */
            JWT.sign(payload, secret, options, (err, token) => {
                if (err) {
                    reject(createError.InternalServerError())
                }
                resolve(token)
            })
        })
    },
}