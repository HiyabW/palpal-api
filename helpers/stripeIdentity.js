const crypto = require('crypto')

const IDENTITY_BETA_SESSION_LIMIT = 53
const SIGNATURE_TOLERANCE_SECONDS = 300

let stripeFetch = (...args) => fetch(...args)

function setStripeFetch(next) {
    stripeFetch = next || ((...args) => fetch(...args))
}

function verifyStripeSignature(payload, header, secret, nowSeconds = Date.now() / 1000) {
    if (!payload || !header || !secret) return false
    const pieces = String(header).split(',')
    const timestamp = pieces.find((part) => part.startsWith('t='))?.slice(2)
    const signatures = pieces
        .filter((part) => part.startsWith('v1='))
        .map((part) => part.slice(3))
    const issuedAt = Number(timestamp)
    if (!issuedAt || !signatures.length) return false
    if (Math.abs(nowSeconds - issuedAt) > SIGNATURE_TOLERANCE_SECONDS) return false

    const expected = crypto
        .createHmac('sha256', secret)
        .update(`${timestamp}.${payload}`)
        .digest('hex')
    const expectedBuf = Buffer.from(expected)
    return signatures.some((signature) => {
        const actual = Buffer.from(signature)
        if (actual.length !== expectedBuf.length) return false
        return crypto.timingSafeEqual(expectedBuf, actual)
    })
}

async function stripeRequest(path, { method = 'POST', fields } = {}) {
    const key = process.env.STRIPE_SECRET_KEY
    if (!key) {
        const error = new Error('Stripe is not configured')
        error.status = 503
        throw error
    }
    const response = await stripeFetch(`https://api.stripe.com/v1${path}`, {
        method,
        headers: {
            Authorization: `Bearer ${key}`,
            ...(fields ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        },
        body: fields ? new URLSearchParams(fields) : undefined,
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
        const error = new Error(body?.error?.message || 'Stripe request failed')
        error.status = 502
        throw error
    }
    return body
}

function createVerificationSession({ userId, returnUrl }) {
    return stripeRequest('/identity/verification_sessions', {
        fields: {
            type: 'document',
            'metadata[userId]': String(userId),
            client_reference_id: String(userId),
            return_url: returnUrl,
            'options[document][require_matching_selfie]': 'true',
        },
    })
}

function retrieveVerificationSession(sessionId) {
    return stripeRequest(`/identity/verification_sessions/${encodeURIComponent(sessionId)}`, {
        method: 'GET',
    })
}

function identityReturnUrl() {
    return (
        process.env.STRIPE_IDENTITY_RETURN_URL ||
        'https://padpal-web.vercel.app/viewProfile?settings=1&identity=return'
    )
}

module.exports = {
    IDENTITY_BETA_SESSION_LIMIT,
    setStripeFetch,
    verifyStripeSignature,
    createVerificationSession,
    retrieveVerificationSession,
    identityReturnUrl,
}
