/**
 * @fileoverview Slim onboarding completeness rules and username normalization.
 */

const { hasRequiredSignupPrompt } = require('./promptCatalog')

/**
 * Profile fields every user must fill before onboarding counts as complete.
 */
const SLIM_REQUIRED_FIELDS = [
    'age',
    'agePreferences',
    'budget',
    'city',
    'gender',
    'genderPreferences',
    'username',
    'phone',
    'expectedMoveOut',
]

/**
 * Strips a leading `@`, trims and lowercases a username; nullish and empty values pass through.
 * @param raw - Username as entered.
 * @returns The normalized username.
 */
function normalizeUsername(raw) {
    if (raw == null || raw === '') return raw
    return String(raw).replace(/^@/, '').trim().toLowerCase()
}

/**
 * Whether a profile field counts as filled: not nullish, not empty, and non-empty for arrays.
 * @param value - Field value.
 * @returns True when filled.
 */
function hasValue(value) {
    if (value == null || value === '') return false
    if (Array.isArray(value)) return value.length > 0
    return true
}

/**
 * Onboarding fields required for this user; Apple/Google sign-ups have no phone.
 * @param user - User document or plain object.
 * @returns Required field names.
 */
function requiredFieldsFor(user) {
    const signedUpWithSso = Array.isArray(user.ssoAccounts) && user.ssoAccounts.length > 0
    return signedUpWithSso
        ? SLIM_REQUIRED_FIELDS.filter((field) => field !== 'phone')
        : SLIM_REQUIRED_FIELDS
}

/**
 * Whether a user has filled every required field and answered the required prompt.
 * @param user - User document or plain object.
 * @returns True when onboarding is complete.
 */
function hasSlimOnboardingComplete(user) {
    if (!user) return false
    return (
        requiredFieldsFor(user).every((field) => hasValue(user[field])) &&
        hasRequiredSignupPrompt(user)
    )
}

module.exports = {
    SLIM_REQUIRED_FIELDS,
    normalizeUsername,
    hasSlimOnboardingComplete,
}
