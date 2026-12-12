/**
 * @fileoverview Builds the lifestyle and hobby badges shown on profiles and listings.
 */

const { pickLifestyleFields } = require('./householdPrefs')

/**
 * Lists a user's lifestyle preferences and hobbies as badge traits.
 * @param user - User document or plain object.
 * @returns Badge traits as `{ key, value }` pairs.
 */
function buildBadgeTraits(user) {
    if (!user) return []

    const lifestyle = pickLifestyleFields(user)
    const traits = Object.entries(lifestyle).map(([key, value]) => ({
        key,
        value,
    }))

    if (Array.isArray(user.hobbies)) {
        for (const hobby of user.hobbies) {
            if (hobby) {
                traits.push({ key: 'hobby', value: hobby })
            }
        }
    }

    return traits
}

/**
 * Merges the badge traits of every tenant in a household, without duplicates.
 * @param tenantUsers - Tenant users.
 * @returns Unique badge traits in first-seen order.
 */
function buildHouseholdBadgeTraits(tenantUsers = []) {
    const seen = new Set()
    const traits = []

    for (const user of tenantUsers) {
        for (const trait of buildBadgeTraits(user)) {
            const id = `${trait.key}:${trait.value}`
            if (seen.has(id)) continue
            seen.add(id)
            traits.push(trait)
        }
    }

    return traits
}

module.exports = {
    buildBadgeTraits,
    buildHouseholdBadgeTraits,
}
