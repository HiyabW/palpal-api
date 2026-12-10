const createError = require('http-errors')
const twilio = require('twilio')

const MOCK_CODE = '000000'
const MOCK_TTL_MS = 10 * 60 * 1000

/** @type {Map<string, { code: string, expiresAt: number }>} */
const mockCodes = new Map()

function toE164(phone) {
    const digits = String(phone || '').replace(/\D/g, '')
    if (digits.length === 10) return `+1${digits}`
    if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`
    if (String(phone || '').startsWith('+') && digits.length >= 10) {
        return `+${digits}`
    }
    throw createError.BadRequest('Enter a valid US phone number')
}

function normalizePhoneDigits(phone) {
    const digits = String(phone || '').replace(/\D/g, '')
    if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1)
    return digits
}

function twilioConfigured() {
    return Boolean(
        process.env.TWILIO_ACCOUNT_SID &&
            process.env.TWILIO_AUTH_TOKEN &&
            process.env.TWILIO_VERIFY_SERVICE_SID
    )
}

function useMockVerify() {
    if (process.env.NODE_ENV === 'test') return true
    if (process.env.TWILIO_VERIFY_MOCK === '1') return true
    return !twilioConfigured()
}

function getTwilioClient() {
    return twilio(
        process.env.TWILIO_ACCOUNT_SID,
        process.env.TWILIO_AUTH_TOKEN
    )
}

/**
 * Start an SMS verification for the given phone.
 * @returns {Promise<{ to: string, status: string, mock?: boolean }>}
 */
async function sendPhoneVerification(phone) {
    const to = toE164(phone)

    if (useMockVerify()) {
        if (!twilioConfigured() && process.env.NODE_ENV === 'production') {
            throw createError.ServiceUnavailable(
                'Phone verification is not configured'
            )
        }
        mockCodes.set(to, {
            code: MOCK_CODE,
            expiresAt: Date.now() + MOCK_TTL_MS,
        })
        return { to, status: 'pending', mock: true }
    }

    try {
        const verification = await getTwilioClient()
            .verify.v2.services(process.env.TWILIO_VERIFY_SERVICE_SID)
            .verifications.create({ to, channel: 'sms' })
        return { to, status: verification.status }
    } catch (err) {
        const message =
            err?.message || 'Could not send verification code. Try again.'
        throw createError(err?.status || 502, message)
    }
}

/**
 * Check an SMS verification code.
 * @returns {Promise<{ to: string, status: string, mock?: boolean }>}
 */
async function checkPhoneVerification(phone, code) {
    const to = toE164(phone)
    const trimmed = String(code || '').trim()

    if (!/^\d{4,10}$/.test(trimmed)) {
        throw createError.BadRequest('Enter the verification code from your SMS')
    }

    if (useMockVerify()) {
        if (!twilioConfigured() && process.env.NODE_ENV === 'production') {
            throw createError.ServiceUnavailable(
                'Phone verification is not configured'
            )
        }
        const entry = mockCodes.get(to)
        if (!entry || entry.expiresAt < Date.now()) {
            mockCodes.delete(to)
            throw createError.BadRequest('Code expired. Request a new one.')
        }
        if (trimmed !== entry.code) {
            throw createError.BadRequest('Invalid verification code')
        }
        mockCodes.delete(to)
        return { to, status: 'approved', mock: true }
    }

    try {
        const check = await getTwilioClient()
            .verify.v2.services(process.env.TWILIO_VERIFY_SERVICE_SID)
            .verificationChecks.create({ to, code: trimmed })

        if (check.status !== 'approved') {
            throw createError.BadRequest('Invalid verification code')
        }
        return { to, status: check.status }
    } catch (err) {
        if (err?.status === 400 || err?.statusCode === 400) {
            throw createError.BadRequest('Invalid verification code')
        }
        if (err?.status && err?.expose) throw err
        const message =
            err?.message || 'Could not verify code. Try again.'
        throw createError(err?.status || 502, message)
    }
}

function clearMockCodes() {
    mockCodes.clear()
}

module.exports = {
    MOCK_CODE,
    checkPhoneVerification,
    clearMockCodes,
    normalizePhoneDigits,
    sendPhoneVerification,
    toE164,
    twilioConfigured,
    useMockVerify,
}
