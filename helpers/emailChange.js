const crypto = require('crypto')
const createError = require('http-errors')

const EMAIL_CHANGE_TTL_MS = 60 * 60 * 1000

function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase()
}

function hashToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex')
}

function createEmailChangeToken() {
    return crypto.randomBytes(32).toString('hex')
}

function useMockEmailVerify() {
    if (process.env.NODE_ENV === 'test') return true
    if (process.env.EMAIL_VERIFY_MOCK === '1') return true
    return !process.env.EMAIL_VERIFY_FROM
}

/**
 * Start an email-change challenge. Stores a hashed token on the user.
 * Returns the raw token only in mock/test so clients can confirm without SMTP.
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
