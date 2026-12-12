/**
 * @fileoverview Scheduled jobs called by Vercel Cron (see vercel.json). Vercel sends
 * `Authorization: Bearer $CRON_SECRET`; without CRON_SECRET set, every call is refused.
 */

const express = require('express')
const router = express.Router()
const createError = require('http-errors')
const crypto = require('crypto')
const asyncHandler = require('../helpers/asyncHandler')
const { refreshStaleIntegrations } = require('../helpers/integrationRefresh')

/**
 * Whether the request carries the cron secret.
 * @param req - Express request.
 * @returns True when CRON_SECRET is set and the bearer token matches it.
 */
function fromCron(req) {
    const secret = process.env.CRON_SECRET
    if (!secret) return false
    const expected = Buffer.from(`Bearer ${secret}`)
    const given = Buffer.from(String(req.headers.authorization || ''))
    return given.length === expected.length && crypto.timingSafeEqual(given, expected)
}

router.get(
    '/refreshIntegrations',
    asyncHandler(async (req, res) => {
        if (!fromCron(req)) throw createError.Unauthorized()
        const result = await refreshStaleIntegrations()
        res.json(result)
    })
)

module.exports = router
