const crypto = require('crypto')
const User = require('../models/userModels')
const { normalizeUsername } = require('./onboarding')
const { normalizePhoneDigits } = require('./phoneVerify')

function looksLikeEmail(value) {
    return String(value || '').includes('@')
}

function looksLikePhone(value) {
    const digits = String(value || '').replace(/\D/g, '')
    return digits.length >= 10 && digits.length <= 11
}

/**
 * Resolve a login identifier to a user (username, phone, or legacy email).
 * @param {string} raw
 * @returns {Promise<import('mongoose').Document|null>}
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
 * Synthetic unique email so the User schema can keep email required while
 * signup no longer collects one from the client.
 * @param {string} phone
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
