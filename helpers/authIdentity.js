/**
 * @fileoverview Login identifier parsing and lookup (username, phone or email).
 */

const crypto = require('crypto')
const User = require('../models/userModels')
const { normalizeUsername } = require('./onboarding')
const { normalizePhoneDigits } = require('./phoneVerify')

/**
 * Whether a login identifier is an email.
 * @param value - Identifier.
 * @returns True when it contains `@`.
 */
function looksLikeEmail(value) {
    return String(value || '').includes('@')
}

/**
 * Whether a login identifier is a 10 or 11 digit phone number.
 * @param value - Identifier.
 * @returns True for phone-like input.
 */
function looksLikePhone(value) {
    const digits = String(value || '').replace(/\D/g, '')
    return digits.length >= 10 && digits.length <= 11
}

/**
 * Resolves a login identifier (username, phone, or legacy email) to a user.
 * @param {string} raw - Identifier as typed.
 * @returns {Promise<import('mongoose').Document|null>} The user, or null when none matches.
 */
async function findUserByLoginIdentifier(raw) {
    const login = String(raw || '').trim()
    if (!login) return null

    if (looksLikeEmail(login)) {
        return User.findOne({ email: login.toLowerCase() })
    }

    if (looksLikePhone(login)) {
        const phone = normalizePhoneDigits(login)
        return User.findOne({ phone })
    }

    const username = normalizeUsername(login)
    if (!username) return null
    return User.findOne({ username })
}

/**
 * Generates a unique placeholder email so the User schema can keep email required while
 * signup no longer collects one.
 * @param {string} phone - The user's phone number.
 * @returns {string} An address under `users.padpal.local`.
 */
function syntheticEmailForPhone(phone) {
    const digits = normalizePhoneDigits(phone) || '0000000000'
    const suffix = crypto.randomBytes(4).toString('hex')
    return `u${digits}.${suffix}@users.padpal.local`
}

module.exports = {
    findUserByLoginIdentifier,
    looksLikeEmail,
    looksLikePhone,
    syntheticEmailForPhone,
}
