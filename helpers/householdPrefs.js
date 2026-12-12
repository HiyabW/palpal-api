/**
 * @fileoverview Household preference derivation for listings with several tenants.
 */

const LIFESTYLE_PREFERENCE_KEYS = [
    'cleanlinessPreferences',
    'petPreferences',
    'smokerPreferences',
    'guestPreferences',
]

/**
 * Intersects the non-empty arrays, ignoring empty or missing ones.
 * @param arrays - Arrays to intersect.
 * @returns Items present in every non-empty array.
 */
function intersectArrays(arrays) {
    const populated = arrays.filter((arr) => Array.isArray(arr) && arr.length > 0)
    if (populated.length === 0) return []

    return populated.reduce((acc, arr) => acc.filter((item) => arr.includes(item)))
}

/**
 * Intersects age ranges into the overlap every range accepts.
 * @param ranges - `{ min, max }` ranges.
 * @returns A single overlapping range, or an empty array when there is none.
 */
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
 * Derives a listing's hard-filter preferences from its accepted tenants: the intersection of
 * their gender preferences (everyone must be comfortable with the candidate) and of their
 * acceptable age ranges. Lifestyle fields are not derived; soft scoring uses each tenant's profile.
 * @param tenantUsers - Accepted tenant users.
 * @returns The household's `genderPreferences` and `agePreferences`.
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

/**
 * Picks the filled lifestyle preference fields from a user.
 * @param user - User document or plain object.
 * @returns The filled lifestyle fields.
 */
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
