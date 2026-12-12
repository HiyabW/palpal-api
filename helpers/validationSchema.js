/**
 * @fileoverview Joi request body schemas shared by the routes.
 */

const Joi = require('@hapi/joi')

const usernameField = Joi.string()
    .trim()
    .pattern(/^@?[a-zA-Z0-9_]{3,30}$/)
    .messages({
        'string.pattern.base':
            'Username must be 3-30 characters (letters, numbers, underscores)',
    })

const registerSchema = Joi.object({
    password: Joi.string().min(4).required(),
    phone: Joi.string().trim().min(7).required(),
    name: Joi.string().allow('').optional(),
    // Optional for legacy clients / tests; new signup does not collect email.
    email: Joi.string().email().lowercase().optional(),
})

const loginSchema = Joi.object({
    password: Joi.string().min(4).required(),
    // Preferred: username or phone number (digits).
    login: Joi.string().trim().min(1).optional(),
    // Legacy email login still accepted for existing accounts/clients.
    email: Joi.string().email().lowercase().optional(),
}).or('login', 'email')

const ssoSignInSchema = Joi.object({
    provider: Joi.string().valid('apple', 'google').required(),
    idToken: Joi.string().max(8192).required(),
    nonce: Joi.string().min(16).max(128).required(),
    name: Joi.string().trim().max(100).allow('').optional(),
})

const phoneSendCodeSchema = Joi.object({
    phone: Joi.string().trim().min(7).required(),
})

const phoneVerifyCodeSchema = Joi.object({
    phone: Joi.string().trim().min(7).required(),
    code: Joi.string().trim().pattern(/^\d{4,10}$/).required(),
})

const surveySchema = Joi.object({
    username: usernameField.optional(),
    phone: Joi.string().trim().min(7).optional(),
    name: Joi.string().allow('').optional(),
    age: Joi.alternatives().try(Joi.date(), Joi.string()).optional(),
    gender: Joi.string().optional(),
    genderPreferences: Joi.array().items(Joi.string()).optional(),
    agePreferences: Joi.array()
        .items(Joi.object({ min: Joi.number(), max: Joi.number() }))
        .optional(),
    budget: Joi.array()
        .items(Joi.object({ min: Joi.number(), max: Joi.number() }))
        .optional(),
    city: Joi.array().items(Joi.string()).optional(),
    neighborhoodId: Joi.string().trim().max(80).optional(),
    roomsMode: Joi.string().valid('vacancy', 'fill').allow(null).optional(),
    cleanlinessPreferences: Joi.string().optional(),
    guestPreferences: Joi.string().optional(),
    leaseType: Joi.array().items(Joi.string()).optional(),
    petPreferences: Joi.string().optional(),
    smokerPreferences: Joi.string().optional(),
    bio: Joi.string().allow('').optional(),
    expectedMoveOut: Joi.alternatives().try(Joi.date(), Joi.string()).optional(),
    moveInFlexibilityMonths: Joi.number().integer().min(0).max(12).optional(),
    hobbies: Joi.array().items(Joi.string()).optional(),
    prompts: Joi.array()
        .items(
            Joi.object({
                id: Joi.string().trim().optional(),
                prompt: Joi.string().trim().min(1).required(),
                answer: Joi.string().trim().min(1).required(),
                emoji: Joi.string().trim().allow('').optional(),
            })
        )
        .min(1)
        .max(3)
        .optional(),
    createdAt: Joi.date().optional(),
    joinedAt: Joi.date().optional(),
    verifiedOnly: Joi.boolean().optional(),
})
    .min(1)
    .prefs({ stripUnknown: true })

const profilePatchSchema = surveySchema.keys({
    images: Joi.array().items(Joi.string()).min(1).max(3).optional(),
    pinterestBoardUrl: Joi.string().trim().max(500).allow('', null).optional(),
})

const changePasswordSchema = Joi.object({
    currentPassword: Joi.string().min(4).required(),
    newPassword: Joi.string().min(4).required(),
}).custom((value, helpers) => {
    if (value.currentPassword === value.newPassword) {
        return helpers.error('any.invalid')
    }
    return value
}).messages({
    'any.invalid': 'New password must be different from the current password',
})

const deleteAccountSchema = Joi.object({
    password: Joi.string().min(4).optional(),
    confirm: Joi.boolean().optional(),
}).unknown(false)

const changeEmailSchema = Joi.object({
    email: Joi.string().email().lowercase().required(),
    password: Joi.string().min(4).required(),
})

const confirmEmailChangeSchema = Joi.object({
    token: Joi.string().trim().min(16).required(),
})

const integrationLinkSchema = Joi.object({
    url: Joi.string().trim().max(500).required(),
}).unknown(false)


const verifyIdentitySchema = Joi.object({
    // Client-side FaceID (face-api.js) reports success; server only flips status after this call.
    success: Joi.boolean().valid(true).required(),
    source: Joi.string().valid('settings', 'survey', 'faceid').default('settings'),
}).unknown(false)

const listingFieldsSchema = {
    address: Joi.string().trim().allow('').optional(),
    neighborhood: Joi.string().trim().allow('').optional(),
    city: Joi.string().trim().allow('').optional(),
    bed: Joi.number().min(0).optional(),
    bath: Joi.number().min(0).optional(),
    rent: Joi.number().min(0).optional(),
    moveInDate: Joi.alternatives().try(Joi.date(), Joi.string()).optional(),
    leaseType: Joi.string().allow('').optional(),
    about: Joi.string().allow('').optional(),
    photos: Joi.array().items(Joi.string()).optional(),
}

const createListingSchema = Joi.object(listingFieldsSchema)

const updateListingSchema = Joi.object(listingFieldsSchema).min(1)

const objectIdString = Joi.string().hex().length(24)

const inviteListingSchema = Joi.object({
    username: usernameField.optional(),
    phone: Joi.string().trim().min(7).optional(),
    email: Joi.string().email().lowercase().optional(),
    invitee: Joi.string().trim().min(3).optional(),
}).or('username', 'phone', 'email', 'invitee')

const listingCandidatesSchema = Joi.object({
    listingId: objectIdString.required(),
})

const listingFeedSchema = Joi.object({}).unknown(false)

/**
 * Ids already in the client's card stack, so the next feed page skips them (KAN-191).
 */
const FEED_EXCLUDE_MAX = 100

const feedPageSchema = Joi.object({
    exclude: Joi.array().items(objectIdString).max(FEED_EXCLUDE_MAX).optional(),
    refresh: Joi.boolean().optional(),
})

const saveListingSwipeSchema = Joi.object({
    listingId: objectIdString.required(),
    targetUserId: objectIdString.optional(),
    isAMatch: Joi.boolean().required(),
})

const getListingMatchSchema = Joi.object({
    listingId: objectIdString.required(),
    seekerId: objectIdString.required(),
})

const sendGroupMessageSchema = Joi.object({
    conversationId: objectIdString.required(),
    message: Joi.string().trim().min(1).required(),
})

const reportSchema = Joi.object({
    targetType: Joi.string().valid('user', 'listing').required(),
    targetUserId: objectIdString.optional(),
    targetListingId: objectIdString.optional(),
    reason: Joi.string().trim().min(3).max(1000).required(),
}).xor('targetUserId', 'targetListingId')

const blockSchema = Joi.object({
    blockedUserId: objectIdString.optional(),
    blockedListingId: objectIdString.optional(),
}).xor('blockedUserId', 'blockedListingId')

const unblockSchema = blockSchema

const reorderImagesSchema = Joi.object({
    imageIds: Joi.array().items(objectIdString).min(1).optional(),
    images: Joi.array().items(Joi.string().uri()).min(1).optional(),
})
    .xor('imageIds', 'images')
    .messages({
        'object.missing': 'Provide ordered imageIds or images URLs',
        'object.xor': 'Provide either imageIds or images, not both',
    })

const instagramBioStartSchema = Joi.object({
    handle: Joi.string().trim().min(1).max(40).required(),
})

const socialHandleSchema = Joi.object({
    handle: Joi.string().trim().min(1).max(40).required(),
})

module.exports = {
    registerSchema,
    loginSchema,
    ssoSignInSchema,
    phoneSendCodeSchema,
    phoneVerifyCodeSchema,
    surveySchema,
    profilePatchSchema,
    verifyIdentitySchema,
    changePasswordSchema,
    deleteAccountSchema,
    changeEmailSchema,
    confirmEmailChangeSchema,
    reorderImagesSchema,
    createListingSchema,
    updateListingSchema,
    inviteListingSchema,
    listingCandidatesSchema,
    listingFeedSchema,
    feedPageSchema,
    saveListingSwipeSchema,
    getListingMatchSchema,
    sendGroupMessageSchema,
    reportSchema,
    blockSchema,
    unblockSchema,
    instagramBioStartSchema,
    socialHandleSchema,
    integrationLinkSchema,
}
