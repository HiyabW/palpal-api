/**
 * @fileoverview Onboarding suggestions for a new account: a free username and a starting photo (KAN-193).
 */

const User = require('../models/userModels')
const { importProviderPhoto } = require('./ssoPhoto')

const USERNAME_MIN = 3
const USERNAME_MAX = 30
const SUFFIX_ATTEMPTS = 5
const SUFFIX_MIN = 10
const SUFFIX_SPAN = 990

/**
 * Turns a name or email local part into a username candidate.
 * @param raw - Name or email.
 * @returns Lowercase letters, digits and underscores, or '' when too short.
 */
function usernameBase(raw) {
    const base = String(raw || '')
        .split('@')[0]
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, USERNAME_MAX - 4)
    return base.length >= USERNAME_MIN ? base : ''
}

/**
 * Finds a free username from the user's name, then email, adding digits if taken.
 * @param user - User document.
 * @returns A free username, or null when none is found.
 */
async function suggestUsername(user) {
    const email = String(user.email || '')
    const bases = [usernameBase(user.name), email.endsWith('.local') ? '' : usernameBase(email)]
    for (const base of bases.filter(Boolean)) {
        const candidates = [base]
        for (let i = 0; i < SUFFIX_ATTEMPTS; i += 1) {
            candidates.push(`${base}${Math.floor(SUFFIX_MIN + Math.random() * SUFFIX_SPAN)}`)
        }
        for (const candidate of candidates) {
            if (!(await User.exists({ username: candidate }))) return candidate
        }
    }
    return null
}

/**
 * Prefill for onboarding. Only fills what the user hasn't set yet; failures fall back to null.
 * @param userId - User id.
 * @returns `{ username, photoUrl }`, each a suggestion or null.
 */
async function signupPrefill(userId) {
    const user = await User.findById(userId).select('+ssoAccounts')
    if (!user) return { username: null, photoUrl: null }

    const username = user.username ? null : await suggestUsername(user)
    const photoUrl = await importProviderPhoto(user).catch((err) => {
        console.warn('signupPrefill: photo import failed', err.message)
        return null
    })
    return { username, photoUrl }
}

module.exports = { signupPrefill, suggestUsername, usernameBase }
