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

function hasSlimOnboardingComplete(user) {
    if (!user) return false
    return (
        SLIM_REQUIRED_FIELDS.every((field) => hasValue(field, user[field])) &&
        hasRequiredSignupPrompt(user)
    )
}

module.exports = {
    SLIM_REQUIRED_FIELDS,
    normalizeUsername,
    hasSlimOnboardingComplete,
}
