/**
 * @fileoverview Shared profile update logic for onboarding and settings.
 */

const createError = require('http-errors')
const User = require('../models/userModels')
const { normalizeUsername, hasSlimOnboardingComplete } = require('./onboarding')
const { locationFieldsFor, LocationError } = require('./neighborhoods')
const { invalidateFeedCache } = require('./redis')
const { normalizePromptAnswers } = require('./promptCatalog')
const { normalizePhoneDigits } = require('./phoneVerify')
const { assertPhoneAvailable } = require('./uniquePhone')
const { loadPinterestBoard } = require('./pinterestBoard')
const { assertCardHasRoom } = require('./integrations')
const { generateDefaultBio, isBlank } = require('./defaultBio')
const { EVENTS, track } = require('./analytics')

/**
 * Profile fields a client may set directly.
 */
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
    'prompts',
    'createdAt',
    'joinedAt',
    'verifiedOnly',
]

/**
 * Applies allowlisted profile fields for the signed-in user (POST /auth/survey and
 * PATCH /auth/profile): validates username, prompts, neighborhood, phone and Pinterest board,
 * marks onboarding complete (writing a starter bio if blank), and invalidates the feed cache.
 * @param {string|import('mongoose').Types.ObjectId} userId - Signed-in user id.
 * @param {Record<string, unknown>} body - Validated request body.
 * @returns {Promise<{ user: import('mongoose').Document, isOnboarded: boolean, updated: object }>} The saved user, onboarding state and update result.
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

    const existingUser = await User.findById(userId).select('+ssoAccounts')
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
            await assertPhoneAvailable(nextPhone, userId)
            allowedFields.phoneVerifiedAt = null
        }
    }

    const unset = {}
    if (Object.prototype.hasOwnProperty.call(body, 'pinterestBoardUrl')) {
        const raw = body.pinterestBoardUrl
        if (raw == null || String(raw).trim() === '') {
            unset.pinterestBoard = 1
        } else {
            assertCardHasRoom(existingUser, 'pinterest')
            allowedFields.pinterestBoard = await loadPinterestBoard(raw)
        }
    }

    const mergedProfile = {
        ...existingUser.toObject(),
        ...allowedFields,
    }

    if (
        allowedFields.bio !== undefined &&
        String(allowedFields.bio) !== String(existingUser.bio || '')
    ) {
        allowedFields.bioGenerated = false
    }

    if (hasSlimOnboardingComplete(mergedProfile)) {
        allowedFields.isOnboarded = true
        if (!existingUser.isOnboarded && isBlank(mergedProfile.bio)) {
            allowedFields.bio = generateDefaultBio(mergedProfile)
            allowedFields.bioGenerated = true
        }
    }

    allowedFields.lastActiveAt = new Date()

    const updateOptions =
        allowedFields.createdAt !== undefined ? { timestamps: false } : undefined

    const update = { $set: allowedFields }
    if (Object.keys(unset).length) update.$unset = unset

    const updated = await User.updateOne(
        { _id: userId },
        update,
        updateOptions
    )

    await invalidateFeedCache(String(userId))

    if (allowedFields.isOnboarded && !existingUser.isOnboarded) {
        track({
            distinctId: userId,
            event: EVENTS.ONBOARDING_COMPLETED,
            set: { is_onboarded: true },
        })
    }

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
