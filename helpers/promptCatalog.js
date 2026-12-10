const REQUIRED_SIGNUP_PROMPT_ID = 'hear-me-out'

/**
 * Server-owned catalog of prepicked funny profile prompts.
 * Signup requires the one marked `required`; settings can answer the rest.
 */
const PROMPT_CATALOG = [
    {
        id: REQUIRED_SIGNUP_PROMPT_ID,
        emoji: '🌶️',
        prompt: 'My biggest hear me out...',
        required: true,
    },
    {
        id: 'home-vibe',
        emoji: '🏠',
        prompt: 'The vibe I want at home is...',
        required: false,
    },
    {
        id: 'green-flag',
        emoji: '✨',
        prompt: 'A green flag in a roommate is...',
        required: false,
    },
    {
        id: 'always-share',
        emoji: '🍜',
        prompt: 'I will always share...',
        required: false,
    },
    {
        id: 'sunday-ritual',
        emoji: '☀️',
        prompt: 'My ideal Sunday morning looks like...',
        required: false,
    },
]

const MAX_PROMPTS = PROMPT_CATALOG.length

function getRequiredSignupPrompt() {
    return PROMPT_CATALOG.find((entry) => entry.required)
}

function findCatalogEntry(promptOrId) {
    if (promptOrId == null) return null
    const needle = String(promptOrId).trim()
    return (
        PROMPT_CATALOG.find((entry) => entry.id === needle) ||
        PROMPT_CATALOG.find((entry) => entry.prompt === needle) ||
        null
    )
}

function hasRequiredSignupPrompt(user) {
    if (!user || !Array.isArray(user.prompts) || user.prompts.length === 0) {
        return false
    }
    const required = getRequiredSignupPrompt()
    return user.prompts.some((entry) => {
        if (!entry || !String(entry.answer || '').trim()) return false
        return (
            entry.id === required.id ||
            entry.prompt === required.prompt ||
            findCatalogEntry(entry.prompt)?.id === required.id
        )
    })
}

/**
 * Validate + normalize client prompt answers against the catalog.
 * Throws Error with message suitable for HTTP 400.
 */
function normalizePromptAnswers(rawPrompts) {
    if (rawPrompts == null) return undefined
    if (!Array.isArray(rawPrompts)) {
        throw new Error('prompts must be an array')
    }
    if (rawPrompts.length > MAX_PROMPTS) {
        throw new Error(`Too many prompts (max ${MAX_PROMPTS} from catalog)`)
    }

    const seen = new Set()
    const normalized = []

    for (const item of rawPrompts) {
        const answer = String(item?.answer ?? '').trim()
        if (!answer) {
            throw new Error('Each prompt answer must be non-empty')
        }

        const catalogEntry =
            findCatalogEntry(item?.id) || findCatalogEntry(item?.prompt)
        if (!catalogEntry) {
            throw new Error('Unknown prompt — answers must use the catalog')
        }
        if (seen.has(catalogEntry.id)) {
            throw new Error('Duplicate catalog prompt answers are not allowed')
        }
        seen.add(catalogEntry.id)

        normalized.push({
            id: catalogEntry.id,
            emoji: catalogEntry.emoji,
            prompt: catalogEntry.prompt,
            answer,
        })
    }

    return normalized
}

function getPromptCatalogPublic() {
    return PROMPT_CATALOG.map(({ id, emoji, prompt, required }) => ({
        id,
        emoji,
        prompt,
        required,
    }))
}

module.exports = {
    PROMPT_CATALOG,
    MAX_PROMPTS,
    REQUIRED_SIGNUP_PROMPT_ID,
    getRequiredSignupPrompt,
    getPromptCatalogPublic,
    findCatalogEntry,
    hasRequiredSignupPrompt,
    normalizePromptAnswers,
}
