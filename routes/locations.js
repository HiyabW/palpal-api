/**
 * @fileoverview Location routes: neighborhood list and resolving a point to a neighborhood.
 */

const express = require('express')
const router = express.Router()
const createError = require('http-errors')
const asyncHandler = require('../helpers/asyncHandler')
const {
    LocationError,
    ensureNeighborhoodsSeeded,
    listNeighborhoods,
    resolveNeighborhoodQuery,
} = require('../helpers/neighborhoods')

router.get('/neighborhoods', asyncHandler(async (req, res) => {
    await ensureNeighborhoodsSeeded()
    res.send({ neighborhoods: listNeighborhoods() })
}))

router.get('/resolve', asyncHandler(async (req, res) => {
    try {
        const result = await resolveNeighborhoodQuery(req.query.q)
        res.send(result)
    } catch (err) {
        if (err instanceof LocationError) {
            throw createError(err.status || 422, err.message)
        }
        throw err
    }
}))

module.exports = router
