/**
 * @fileoverview SMS phone verification through Twilio Verify, with an in-memory mock (code
 * `000000`) for tests and unconfigured environments outside production.
 */

const createError = require('http-errors')
const twilio = require('twilio')

const MOCK_CODE = '000000'
const MOCK_TTL_MS = 10 * 60 * 1000

/** @type {Map<string, { code: string, expiresAt: number }>} */
const mockCodes = new Map()

/**
 * Converts a US phone number to E.164.
 * @param phone - Phone in any format.
 * @returns The `+1XXXXXXXXXX` number.
 * @throws {import('http-errors').HttpError} 400 for numbers that are not valid US numbers.
 */
function toE164(phone) {
    const digits = String(phone || '').replace(/\D/g, '')
    if (digits.length === 10) return `+1${digits}`
    if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`
    if (String(phone || '').startsWith('+') && digits.length >= 10) {
        return `+${digits}`
    }
    throw createError.BadRequest('Enter a valid US phone number')
}

/**
 * Reduces a phone number to its 10 local digits (dropping a leading US 1).
 * @param phone - Phone in any format.
 * @returns The digits.
 */
function normalizePhoneDigits(phone) {
    const digits = String(phone || '').replace(/\D/g, '')
    if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1)
    return digits
}

/**
 * Whether all Twilio Verify credentials are set.
 * @returns True when configured.
 */
function twilioConfigured() {
    return Boolean(
        process.env.TWILIO_ACCOUNT_SID &&
            process.env.TWILIO_AUTH_TOKEN &&
            process.env.TWILIO_VERIFY_SERVICE_SID
    )
}

/**
 * Whether to use the mock verifier: under tests, with TWILIO_VERIFY_MOCK=1, or without Twilio.
 * @returns True when mocked.
 */
function useMockVerify() {
    if (process.env.NODE_ENV === 'test') return true
    if (process.env.TWILIO_VERIFY_MOCK === '1') return true
    return !twilioConfigured()
}

/**
 * Creates a Twilio client from the environment.
 * @returns The client.
 */
function getTwilioClient() {
    return twilio(
        process.env.TWILIO_ACCOUNT_SID,
        process.env.TWILIO_AUTH_TOKEN
    )
}

/**
 * Starts an SMS verification for a phone, or stores the mock code when Twilio is mocked.
 * @param {string} phone - US phone number in any format.
 * @returns {Promise<{ to: string, status: string, mock?: boolean }>} The E.164 number and status.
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
 * Checks an SMS verification code.
 * @param {string} phone - US phone number in any format.
 * @param {string} code - Code the user entered.
 * @returns {Promise<{ to: string, status: string, mock?: boolean }>} The E.164 number and `approved`.
 * @throws {import('http-errors').HttpError} 400 for a wrong or expired code.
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

/**
 * Forgets all mock codes (tests only).
 */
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
