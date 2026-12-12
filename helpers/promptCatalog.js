/**
 * @fileoverview Profile prompt catalog and validation of users' prompt answers.
 */

const {
    MAX_PROFILE_PROMPTS,
    assertPromptCount,
} = require('./profileLimits')

/**
 * Default prompt for seeds and fallbacks.
 */
const REQUIRED_SIGNUP_PROMPT_ID = 'hear-me-out'

/**
 * Server-owned catalog of profile prompts. Signup and settings need any one answered catalog
 * prompt (KAN-123); profiles store at most MAX_PROFILE_PROMPTS answers.
 */
const PROMPT_CATALOG = [
    {
        id: REQUIRED_SIGNUP_PROMPT_ID,
        emoji: '🌶️',
        prompt: 'My biggest hear me out...',
        required: false,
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

/** Max answers a profile may store (catalog can be larger). */
const MAX_PROMPTS = MAX_PROFILE_PROMPTS

/**
 * Default catalog entry for seeds and fallbacks (not a hard requirement).
 * @returns The `hear-me-out` entry, or the first catalog entry.
 */
function getRequiredSignupPrompt() {
    return (
        PROMPT_CATALOG.find((entry) => entry.id === REQUIRED_SIGNUP_PROMPT_ID) ||
        PROMPT_CATALOG[0]
    )
}

/**
 * Finds a catalog entry by id or exact prompt text.
 * @param promptOrId - Prompt id or text.
 * @returns The entry, or null.
 */
function findCatalogEntry(promptOrId) {
    if (promptOrId == null) return null
    const needle = String(promptOrId).trim()
    return (
        PROMPT_CATALOG.find((entry) => entry.id === needle) ||
        PROMPT_CATALOG.find((entry) => entry.prompt === needle) ||
        null
    )
}

/**
 * Whether the user has at least one non-empty answer to a catalog prompt.
 * @param user - User document or plain object.
 * @returns True when such an answer exists.
 */
function hasRequiredSignupPrompt(user) {
    if (!user || !Array.isArray(user.prompts) || user.prompts.length === 0) {
        return false
    }
    return user.prompts.some((entry) => {
        if (!entry || !String(entry.answer || '').trim()) return false
        return Boolean(findCatalogEntry(entry.id) || findCatalogEntry(entry.prompt))
    })
}

/**
 * Validates client prompt answers against the catalog and rewrites them with catalog ids,
 * emoji and wording.
 * @param rawPrompts - Answers from the client.
 * @returns Normalized answers, or undefined when none were sent.
 * @throws Error with a message suitable for an HTTP 400.
 */
function normalizePromptAnswers(rawPrompts) {
    if (rawPrompts == null) return undefined
    if (!Array.isArray(rawPrompts)) {
        throw new Error('prompts must be an array')
    }
    assertPromptCount(rawPrompts.length)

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

/**
 * The catalog as served to clients.
 * @returns Catalog entries with id, emoji, prompt and required flag.
 */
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
