/**
 * @fileoverview Prompt and photo count limits that keep profile cards scannable.
 */

const createError = require('http-errors')

const MIN_PROFILE_PROMPTS = 1
const MAX_PROFILE_PROMPTS = 3
const MIN_PROFILE_PHOTOS = 1
const MAX_PROFILE_PHOTOS = 3

/**
 * Validates the number of answered prompts.
 * @param count - Answered prompt count.
 * @throws Error when below the minimum or above the maximum.
 */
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

/**
 * Validates the number of profile photos.
 * @param count - Photo count.
 * @param options - Validation options.
 * @param options.allowEmpty - Accept zero photos (e.g. before the first upload).
 * @throws {import('http-errors').HttpError} 400 when the count is invalid or out of range.
 */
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
