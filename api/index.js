/**
 * @fileoverview Vercel serverless entry. Loads the Express app and, if loading fails,
 * answers every request with a 500 JSON body so the failure shows up in logs.
 */
require('../helpers/nodeCompat')

let app

try {
    ({ app } = require('../app'))
} catch (err) {
    console.error('[vercel] failed to load app:', err)
    module.exports = (req, res) => {
        res.statusCode = 500
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({
            error: {
                status: 500,
                message: 'Failed to boot API',
                detail: err?.message || String(err),
            },
        }))
    }
    return
}

module.exports = app
