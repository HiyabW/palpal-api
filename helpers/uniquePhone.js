/**
 * @fileoverview Optional one-account-per-phone enforcement.
 */

const createError = require('http-errors')
const User = require('../models/userModels')
const { normalizePhoneDigits } = require('./phoneVerify')

/**
 * Reads the ENFORCE_UNIQUE_PHONE flag (`1`, `true` or `yes`).
 * @returns True when uniqueness is enforced.
 */
function enforceUniquePhoneEnabled() {
    const raw = String(process.env.ENFORCE_UNIQUE_PHONE || '').trim().toLowerCase()
    return raw === '1' || raw === 'true' || raw === 'yes'
}

/**
 * Rejects when another account already owns this phone.
 * No-op unless ENFORCE_UNIQUE_PHONE is enabled (off for multi-account testing).
 * @param {string} phone - Phone number in any format.
 * @param {string|import('mongoose').Types.ObjectId} [excludeUserId] - The current user, who may keep their own number.
 * @returns {Promise<void>} Resolves when the number is free.
 * @throws {import('http-errors').HttpError} 409 when another account has the number.
 */
async function assertPhoneAvailable(phone, excludeUserId) {
    if (!enforceUniquePhoneEnabled()) return

    const digits = normalizePhoneDigits(phone)
    if (!digits) return

    const query = { phone: digits }
    if (excludeUserId) {
        query._id = { $ne: excludeUserId }
    }

    const taken = await User.findOne(query).select('_id')
    if (taken) {
        throw createError.Conflict('This phone number is already registered to another account')
    }
}

module.exports = {
    assertPhoneAvailable,
    enforceUniquePhoneEnabled,
}
