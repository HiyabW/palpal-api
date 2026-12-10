const { pickLifestyleFields } = require('./householdPrefs')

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
