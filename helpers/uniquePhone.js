const createError = require('http-errors')
const User = require('../models/userModels')
const { normalizePhoneDigits } = require('./phoneVerify')

function enforceUniquePhoneEnabled() {
    const raw = String(process.env.ENFORCE_UNIQUE_PHONE || '').trim().toLowerCase()
    return raw === '1' || raw === 'true' || raw === 'yes'
}

/**
 * Reject when another account already owns this phone.
 * No-op unless ENFORCE_UNIQUE_PHONE is enabled (off for multi-account testing).
 *
 * @param {string} phone
 * @param {string|import('mongoose').Types.ObjectId} [excludeUserId]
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
