const createError = require('http-errors')
const User = require('../models/userModels')
const { normalizeUsername, hasSlimOnboardingComplete } = require('./onboarding')
const { locationFieldsFor, LocationError } = require('./neighborhoods')
const { invalidateFeedCache } = require('./redis')
const { normalizePromptAnswers } = require('./promptCatalog')
const { normalizePhoneDigits } = require('./phoneVerify')

const PROFILE_FIELD_KEYS = [
    'phone',
    'name',
    'age',
    'gender',
    'genderPreferences',
    'agePreferences',
    'budget',
    'city',
    'roomsMode',
    'cleanlinessPreferences',
    'guestPreferences',
    'leaseType',
    'petPreferences',
    'smokerPreferences',
    'bio',
    'expectedMoveOut',
    'moveInFlexibilityMonths',
    'hobbies',
    'instagram',
    'twitter',
    'tiktok',
    'prompts',
    'createdAt',
    'joinedAt',
    'verifiedOnly',
]

/**
 * Apply allowlisted profile fields for the authenticated user.
 * Shared by POST /auth/survey and PATCH /auth/profile.
 *
 * @param {string|import('mongoose').Types.ObjectId} userId
 * @param {Record<string, unknown>} body - validated request body (may include username)
 * @returns {Promise<{ user: import('mongoose').Document, isOnboarded: boolean, updated: object }>}
 */
async function applyProfileUpdate(userId, body) {
    const allowedFields = {}

    for (const key of PROFILE_FIELD_KEYS) {
        if (body[key] !== undefined) {
            allowedFields[key] = body[key]
        }
    }

    if (allowedFields.verifiedOnly !== undefined) {
        allowedFields.verifiedOnly = allowedFields.verifiedOnly === true
    }

    if (body.username !== undefined) {
        const normalizedUsername = normalizeUsername(body.username)
        const taken = await User.findOne({
            username: normalizedUsername,
            _id: { $ne: userId },
        })
        if (taken) throw createError.Conflict('Username is already taken')
        allowedFields.username = normalizedUsername
    }

    if (allowedFields.prompts !== undefined) {
        try {
            allowedFields.prompts = normalizePromptAnswers(allowedFields.prompts)
        } catch (err) {
            throw createError.BadRequest(err.message || 'Invalid prompts')
        }
    }

    const existingUser = await User.findById(userId)
    if (!existingUser) throw createError.NotFound('User not found')

    if (body.neighborhoodId !== undefined) {
        try {
            Object.assign(allowedFields, locationFieldsFor(body.neighborhoodId))
        } catch (err) {
            if (err instanceof LocationError) {
                throw createError(err.status || 400, err.message)
            }
            throw err
        }
    }

    if (allowedFields.phone !== undefined) {
        const nextPhone = normalizePhoneDigits(allowedFields.phone)
        allowedFields.phone = nextPhone
        const previous = normalizePhoneDigits(existingUser.phone || '')
        if (nextPhone !== previous) {
            allowedFields.phoneVerifiedAt = null
        }
    }

    const mergedProfile = {
        ...existingUser.toObject(),
        ...allowedFields,
    }

    if (hasSlimOnboardingComplete(mergedProfile)) {
        allowedFields.isOnboarded = true
    }

    allowedFields.lastActiveAt = new Date()

    const updateOptions =
        allowedFields.createdAt !== undefined ? { timestamps: false } : undefined

    const updated = await User.updateOne(
        { _id: userId },
        { $set: allowedFields },
        updateOptions
    )

    await invalidateFeedCache(String(userId))

    const user = await User.findById(userId).select('-password')
    if (!user) throw createError.NotFound('User not found')

    return {
        user,
        updated,
        isOnboarded: Boolean(allowedFields.isOnboarded ?? existingUser.isOnboarded),
    }
}

module.exports = {
    PROFILE_FIELD_KEYS,
    applyProfileUpdate,
}
