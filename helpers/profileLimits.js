const createError = require('http-errors')

/** Profile Q&A answers and photos are capped to keep cards scannable. */
const MIN_PROFILE_PROMPTS = 1
const MAX_PROFILE_PROMPTS = 3
const MIN_PROFILE_PHOTOS = 1
const MAX_PROFILE_PHOTOS = 3

function assertPromptCount(count) {
    if (!Number.isInteger(count) || count < MIN_PROFILE_PROMPTS) {
        throw new Error(
            `Answer at least ${MIN_PROFILE_PROMPTS} fun question${MIN_PROFILE_PROMPTS === 1 ? '' : 's'}`
        )
    }
    if (count > MAX_PROFILE_PROMPTS) {
        throw new Error(
            `Too many prompts (max ${MAX_PROFILE_PROMPTS})`
        )
    }
}

function assertPhotoCount(count, { allowEmpty = false } = {}) {
    if (!Number.isInteger(count) || count < 0) {
        throw createError.BadRequest('Invalid photo count')
    }
    if (count === 0) {
        if (allowEmpty) return
        throw createError.BadRequest(
            `Keep at least ${MIN_PROFILE_PHOTOS} profile photo`
        )
    }
    if (count < MIN_PROFILE_PHOTOS) {
        throw createError.BadRequest(
            `Profiles need at least ${MIN_PROFILE_PHOTOS} photo`
        )
    }
    if (count > MAX_PROFILE_PHOTOS) {
        throw createError.BadRequest(
            `Profiles can have at most ${MAX_PROFILE_PHOTOS} photos`
        )
    }
}

module.exports = {
    MIN_PROFILE_PROMPTS,
    MAX_PROFILE_PROMPTS,
    MIN_PROFILE_PHOTOS,
    MAX_PROFILE_PHOTOS,
    assertPromptCount,
    assertPhotoCount,
}
