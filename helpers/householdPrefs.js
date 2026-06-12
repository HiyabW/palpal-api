const LIFESTYLE_PREFERENCE_KEYS = [
    'cleanlinessPreferences',
    'petPreferences',
    'smokerPreferences',
    'guestPreferences',
]

function intersectArrays(arrays) {
    const populated = arrays.filter((arr) => Array.isArray(arr) && arr.length > 0)
    if (populated.length === 0) return []

    return populated.reduce((acc, arr) => acc.filter((item) => arr.includes(item)))
}

function intersectAgeRanges(ranges) {
    const populated = ranges.filter(
        (range) =>
            range &&
            typeof range.min === 'number' &&
            typeof range.max === 'number'
    )
    if (populated.length === 0) return []

    const min = Math.max(...populated.map((range) => range.min))
    const max = Math.min(...populated.map((range) => range.max))
    if (min > max) return []

    return [{ min, max }]
}

/**
 * Derive hard-filter prefs for a listing from accepted tenant User profiles.
 * genderPreferences: intersection — everyone must be comfortable with the candidate.
 * agePreferences: intersection of acceptable roommate age ranges.
 * Lifestyle fields are not derived here; soft scoring uses each tenant's profile.
 */
function deriveHouseholdPrefs(tenantUsers = []) {
    if (!tenantUsers.length) {
        return {
            genderPreferences: [],
            agePreferences: [],
        }
    }

    return {
        genderPreferences: intersectArrays(
            tenantUsers.map((user) => user.genderPreferences)
        ),
        agePreferences: intersectAgeRanges(
            tenantUsers.flatMap((user) => user.agePreferences || [])
        ),
    }
}

function pickLifestyleFields(user) {
    if (!user) return {}
    return LIFESTYLE_PREFERENCE_KEYS.reduce((fields, key) => {
        if (user[key] != null && user[key] !== '') {
            fields[key] = user[key]
        }
        return fields
    }, {})
}

module.exports = {
    deriveHouseholdPrefs,
    intersectArrays,
    intersectAgeRanges,
    pickLifestyleFields,
}
