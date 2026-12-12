/**
 * @fileoverview Email change challenges: token creation, hashing, verification and cleanup.
 */

const crypto = require('crypto')
const createError = require('http-errors')

const EMAIL_CHANGE_TTL_MS = 60 * 60 * 1000

/**
 * Trims and lowercases an email address.
 * @param email - Email as entered.
 * @returns The normalized address.
 */
function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase()
}

/**
 * Hashes a challenge token for storage.
 * @param token - Raw token.
 * @returns The SHA-256 hex digest.
 */
function hashToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex')
}

/**
 * Creates a random challenge token.
 * @returns A 64-character hex token.
 */
function createEmailChangeToken() {
    return crypto.randomBytes(32).toString('hex')
}

/**
 * Whether email verification is mocked: under tests, with EMAIL_VERIFY_MOCK=1, or with no sender configured.
 * @returns True when mocked.
 */
function useMockEmailVerify() {
    if (process.env.NODE_ENV === 'test') return true
    if (process.env.EMAIL_VERIFY_MOCK === '1') return true
    return !process.env.EMAIL_VERIFY_FROM
}

/**
 * Starts an email-change challenge: the hashed token and expiry are stored on the user,
 * and the raw token is only exposed to clients in mock/test mode (no SMTP).
 * @param newEmail - Requested email address.
 * @returns Fields to store on the user, plus `rawToken` and whether verification is mocked.
 * @throws {import('http-errors').HttpError} 400 for an invalid address.
 */
function buildPendingEmailChange(newEmail) {
    const pendingEmail = normalizeEmail(newEmail)
    if (!pendingEmail || !pendingEmail.includes('@')) {
        throw createError.BadRequest('Enter a valid email address')
    }

    const token = createEmailChangeToken()
    return {
        pendingEmail,
        emailChangeTokenHash: hashToken(token),
        emailChangeExpiresAt: new Date(Date.now() + EMAIL_CHANGE_TTL_MS),
        rawToken: token,
        mock: useMockEmailVerify(),
    }
}

/**
 * Checks a submitted token against the user's pending, unexpired email change in constant time.
 * @param user - User document.
 * @param token - Submitted raw token.
 * @throws {import('http-errors').HttpError} 400 when nothing is pending, it expired, or the token is wrong.
 */
function assertEmailChangeToken(user, token) {
    if (!user?.emailChangeTokenHash || !user?.emailChangeExpiresAt || !user?.pendingEmail) {
        throw createError.BadRequest('No email change is pending')
    }
    if (new Date(user.emailChangeExpiresAt).getTime() < Date.now()) {
        throw createError.BadRequest('Email change link expired. Request a new one.')
    }
    const incoming = hashToken(token)
    const expected = user.emailChangeTokenHash
    const a = Buffer.from(incoming)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw createError.BadRequest('Invalid or expired email change token')
    }
}

/**
 * Fields that clear a pending email change.
 * @returns The update to apply to the user.
 */
function clearEmailChangeFields() {
    return {
        pendingEmail: null,
        emailChangeTokenHash: null,
        emailChangeExpiresAt: null,
    }
}

module.exports = {
    EMAIL_CHANGE_TTL_MS,
    assertEmailChangeToken,
    buildPendingEmailChange,
    clearEmailChangeFields,
    hashToken,
    normalizeEmail,
    useMockEmailVerify,
}
