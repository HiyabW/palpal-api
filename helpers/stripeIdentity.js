/**
 * @fileoverview Minimal Stripe Identity client: verification sessions and webhook signature checks.
 */

const crypto = require('crypto')

/**
 * Maximum verification sessions the beta budget allows.
 */
const IDENTITY_BETA_SESSION_LIMIT = 53
const SIGNATURE_TOLERANCE_SECONDS = 300

/**
 * Calls the global fetch.
 * @param args - Fetch arguments.
 * @returns The fetch promise.
 */
function defaultFetch(...args) {
    return fetch(...args)
}

/** Fetch implementation used for Stripe calls; replaceable in tests. */
let stripeFetch = defaultFetch

/**
 * Replaces the fetch used for Stripe calls (tests only).
 * @param next - Fetch replacement, or nothing to restore the global fetch.
 */
function setStripeFetch(next) {
    stripeFetch = next || defaultFetch
}

/**
 * Verifies a Stripe webhook `Stripe-Signature` header (v1 HMAC, five-minute tolerance).
 * @param payload - Raw request body.
 * @param header - Signature header value.
 * @param secret - Webhook signing secret.
 * @param nowSeconds - Current time in seconds.
 * @returns True when any v1 signature matches within the tolerance.
 */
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

/**
 * Calls the Stripe REST API with form-encoded fields.
 * @param path - API path after `/v1`.
 * @param options - Request options.
 * @param options.method - HTTP method.
 * @param options.fields - Form fields to send.
 * @returns The parsed response body.
 * @throws Error with status 503 when Stripe is not configured, 502 when Stripe fails.
 */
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

/**
 * Starts a document plus selfie verification session for a user.
 * @param params - Session parameters.
 * @param params.userId - User being verified.
 * @param params.returnUrl - Where Stripe sends the user afterwards.
 * @returns The Stripe verification session.
 */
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

/**
 * Fetches a verification session.
 * @param sessionId - Stripe session id.
 * @returns The Stripe verification session.
 */
function retrieveVerificationSession(sessionId) {
    return stripeRequest(`/identity/verification_sessions/${encodeURIComponent(sessionId)}`, {
        method: 'GET',
    })
}

/**
 * URL Stripe returns users to after verification.
 * @returns STRIPE_IDENTITY_RETURN_URL, or the production settings page.
 */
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
