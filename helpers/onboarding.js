const { hasRequiredSignupPrompt } = require('./promptCatalog')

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

function normalizeUsername(raw) {
    if (raw == null || raw === '') return raw
    return String(raw).replace(/^@/, '').trim().toLowerCase()
}

function hasValue(field, value) {
    if (value == null || value === '') return false
    if (Array.isArray(value)) return value.length > 0
    return true
}

/**
 * Onboarding fields required for this user; Apple/Google sign-ups have no phone.
 * @param {object} user
 * @returns {string[]}
 */
function requiredFieldsFor(user) {
    const signedUpWithSso = Array.isArray(user.ssoAccounts) && user.ssoAccounts.length > 0
    return signedUpWithSso
        ? SLIM_REQUIRED_FIELDS.filter((field) => field !== 'phone')
        : SLIM_REQUIRED_FIELDS
}

function hasSlimOnboardingComplete(user) {
    if (!user) return false
    return (
        requiredFieldsFor(user).every((field) => hasValue(field, user[field])) &&
        hasRequiredSignupPrompt(user)
    )
}

module.exports = {
    SLIM_REQUIRED_FIELDS,
    normalizeUsername,
    hasSlimOnboardingComplete,
}
