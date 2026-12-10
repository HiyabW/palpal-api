const express = require('express');
const router = express.Router();
const createError = require('http-errors')
const User = require('../models/userModels')
const {
    registerSchema,
    loginSchema,
    surveySchema,
    verifyIdentitySchema,
    phoneSendCodeSchema,
    phoneVerifyCodeSchema,
    changePasswordSchema,
    deleteAccountSchema,
    changeEmailSchema,
    confirmEmailChangeSchema,
} = require('../helpers/validationSchema')
const { signAccessToken, signRefreshToken, verifyRefreshToken, verifyAccessToken } = require('../helpers/jwtHelper')
const { setAuthCookies, clearAuthCookies } = require('../helpers/authCookies')
const { normalizeUsername, hasSlimOnboardingComplete } = require('../helpers/onboarding')
const {
    REQUIRED_SIGNUP_PROMPT_ID,
    getPromptCatalogPublic,
    normalizePromptAnswers,
} = require('../helpers/promptCatalog')
const {
    checkPhoneVerification,
    normalizePhoneDigits,
    sendPhoneVerification,
} = require('../helpers/phoneVerify')
const {
    assertEmailChangeToken,
    buildPendingEmailChange,
    clearEmailChangeFields,
    hashToken,
    normalizeEmail,
} = require('../helpers/emailChange')
const { deleteAccountData } = require('../helpers/deleteAccount')
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')
const { authLimiter, phoneVerifyLimiter } = require('../helpers/rateLimit')

async function touchLastActive(userId) {
    await User.updateOne({ _id: userId }, { $set: { lastActiveAt: new Date() } })
}

router.get('/prompt-catalog', asyncHandler(async (req, res) => {
    res.send({
        prompts: getPromptCatalogPublic(),
        requiredPromptId: REQUIRED_SIGNUP_PROMPT_ID,
    })
}))

router.get('/me', verifyAccessToken, asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id).select('-password')
    if (!user) throw createError.NotFound('User not found')
    res.send({
        user: {
            id: user._id,
            email: user.email,
            pendingEmail: user.pendingEmail || null,
            username: user.username,
            phone: user.phone,
            phoneVerifiedAt: user.phoneVerifiedAt || null,
            name: user.name,
            gender: user.gender,
            roomsMode: user.roomsMode,
            lastActiveAt: user.lastActiveAt,
            isOnboarded: user.isOnboarded,
            prompts: user.prompts || [],
            isVerified: Boolean(user.isVerified),
            identityVerifiedAt: user.identityVerifiedAt || null,
            verificationStatus: user.isVerified ? 'complete' : 'incomplete',
            instagram: user.instagram || '',
            twitter: user.twitter || '',
            tiktok: user.tiktok || '',
        },
    })
}))

router.post(
    '/phone/send-code',
    verifyAccessToken,
    phoneVerifyLimiter,
    validate(phoneSendCodeSchema),
    asyncHandler(async (req, res) => {
        const phone = normalizePhoneDigits(req.body.phone)
        const result = await sendPhoneVerification(phone)
        res.send({
            ok: true,
            status: result.status,
            mock: Boolean(result.mock),
        })
    })
)

router.post(
    '/phone/verify-code',
    verifyAccessToken,
    phoneVerifyLimiter,
    validate(phoneVerifyCodeSchema),
    asyncHandler(async (req, res) => {
        const phone = normalizePhoneDigits(req.body.phone)
        await checkPhoneVerification(phone, req.body.code)

        const phoneVerifiedAt = new Date()
        await User.updateOne(
            { _id: req.user._id },
            {
                $set: {
                    phone,
                    phoneVerifiedAt,
                    lastActiveAt: new Date(),
                },
            }
        )

        res.send({
            ok: true,
            phone,
            phoneVerifiedAt,
        })
    })
)

router.post('/register', authLimiter, validate(registerSchema), asyncHandler(async (req, res, next) => {
    const doesExist = await User.findOne({ email: req.body.email })
    if (doesExist) throw createError.Conflict(`${req.body.email} is already registered`)

    const { email, password, phone, name } = req.body
    const user = new User({
        email,
        password,
        phone,
        name,
        lastActiveAt: new Date(),
    })
    const savedUser = await user.save()
    const accessToken = await signAccessToken(savedUser.id)
    const refreshToken = await signRefreshToken(savedUser.id)

    setAuthCookies(res, { accessToken, refreshToken })

    res.send({ id: savedUser._id })
}))

router.post('/login', authLimiter, validate(loginSchema), asyncHandler(async (req, res, next) => {
    const user = await User.findOne({ email: req.body.email })
    if (!user) throw createError.NotFound('User Not Registered')
    const isMatch = await user.isValidPassword(req.body.password)
    if (!isMatch) throw createError.Unauthorized('Username/password not valid')

    await touchLastActive(user._id)

    const gender = user?.gender
    const id = user?._id
    const isOnboarded = user?.isOnboarded

    const accessToken = await signAccessToken(user.id)
    const refreshToken = await signRefreshToken(user.id)

    setAuthCookies(res, { accessToken, refreshToken })

    res.send({ gender, id, isOnboarded })
}))

router.post('/survey', verifyAccessToken, validate(surveySchema), asyncHandler(async (req, res, next) => {
    const {
        username,
        phone,
        name,
        age,
        gender,
        genderPreferences,
        agePreferences,
        budget,
        city,
        roomsMode,
        cleanlinessPreferences,
        guestPreferences,
        leaseType,
        petPreferences,
        smokerPreferences,
        bio,
        expectedMoveOut,
        hobbies,
        instagram,
        twitter,
        tiktok,
        prompts,
        createdAt,
        joinedAt,
    } = req.body

    const allowedFields = {
        phone,
        name,
        age,
        gender,
        genderPreferences,
        agePreferences,
        budget,
        city,
        roomsMode,
        cleanlinessPreferences,
        guestPreferences,
        leaseType,
        petPreferences,
        smokerPreferences,
        bio,
        expectedMoveOut,
        hobbies,
        instagram,
        twitter,
        tiktok,
        prompts,
        createdAt,
        joinedAt,
    }

    if (username !== undefined) {
        const normalizedUsername = normalizeUsername(username)
        const taken = await User.findOne({
            username: normalizedUsername,
            _id: { $ne: req.user._id },
        })
        if (taken) throw createError.Conflict('Username is already taken')
        allowedFields.username = normalizedUsername
    }

    Object.keys(allowedFields).forEach((key) => {
        if (allowedFields[key] === undefined) {
            delete allowedFields[key]
        }
    })

    if (allowedFields.prompts !== undefined) {
        try {
            allowedFields.prompts = normalizePromptAnswers(allowedFields.prompts)
        } catch (err) {
            throw createError.BadRequest(err.message || 'Invalid prompts')
        }
    }

    const existingUser = await User.findById(req.user._id)
    if (!existingUser) throw createError.NotFound('User not found')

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

    // Allow seed/admin patches of createdAt without mongoose timestamps overwriting them.
    const updateOptions =
        allowedFields.createdAt !== undefined ? { timestamps: false } : undefined

    const updated = await User.updateOne(
        { _id: req.user._id },
        { $set: allowedFields },
        updateOptions
    )

    res.send({
        updated,
        isOnboarded: Boolean(allowedFields.isOnboarded ?? existingUser.isOnboarded),
    })
}))

router.post('/refreshToken', asyncHandler(async (req, res, next) => {
    const refreshToken = req.cookies?.refreshToken
    if (!refreshToken) throw createError.Unauthorized('No refresh token')
    const userId = await verifyRefreshToken(refreshToken)

    const accessToken = await signAccessToken(userId)
    const newRefreshToken = await signRefreshToken(userId)

    setAuthCookies(res, { accessToken, refreshToken: newRefreshToken })

    res.send({ ok: true })
}))

router.post(
    '/changePassword',
    verifyAccessToken,
    authLimiter,
    validate(changePasswordSchema),
    asyncHandler(async (req, res) => {
        const user = await User.findById(req.user._id)
        if (!user) throw createError.NotFound('User not found')

        const isMatch = await user.isValidPassword(req.body.currentPassword)
        if (!isMatch) throw createError.Unauthorized('Current password is incorrect')

        user.password = req.body.newPassword
        user.lastActiveAt = new Date()
        await user.save()

        res.send({
            ok: true,
            message: 'Password updated.',
        })
    })
)

router.post(
    '/deleteAccount',
    verifyAccessToken,
    authLimiter,
    validate(deleteAccountSchema),
    asyncHandler(async (req, res) => {
        const user = await User.findById(req.user._id)
        if (!user) throw createError.NotFound('User not found')

        if (req.body.password) {
            const isMatch = await user.isValidPassword(req.body.password)
            if (!isMatch) throw createError.Unauthorized('Password is incorrect')
        }

        const result = await deleteAccountData(user._id)
        if (!result.deletedCount) {
            throw createError.NotFound('User not found')
        }

        clearAuthCookies(res)
        res.send({
            ok: true,
            message: 'Account deleted.',
        })
    })
)

router.post(
    '/changeEmail',
    verifyAccessToken,
    authLimiter,
    validate(changeEmailSchema),
    asyncHandler(async (req, res) => {
        const user = await User.findById(req.user._id)
        if (!user) throw createError.NotFound('User not found')

        const isMatch = await user.isValidPassword(req.body.password)
        if (!isMatch) throw createError.Unauthorized('Password is incorrect')

        const nextEmail = normalizeEmail(req.body.email)
        if (nextEmail === user.email) {
            throw createError.BadRequest('New email must be different from the current email')
        }

        const taken = await User.findOne({
            $or: [{ email: nextEmail }, { pendingEmail: nextEmail }],
            _id: { $ne: user._id },
        })
        if (taken) throw createError.Conflict(`${nextEmail} is already registered`)

        const pending = buildPendingEmailChange(nextEmail)
        await User.updateOne(
            { _id: user._id },
            {
                $set: {
                    pendingEmail: pending.pendingEmail,
                    emailChangeTokenHash: pending.emailChangeTokenHash,
                    emailChangeExpiresAt: pending.emailChangeExpiresAt,
                    lastActiveAt: new Date(),
                },
            }
        )

        const response = {
            ok: true,
            pendingEmail: pending.pendingEmail,
            message: 'Check your inbox to confirm the new email.',
        }
        if (pending.mock) {
            response.mock = true
            response.confirmToken = pending.rawToken
        }
        res.send(response)
    })
)

router.post(
    '/confirmEmailChange',
    authLimiter,
    validate(confirmEmailChangeSchema),
    asyncHandler(async (req, res) => {
        const token = String(req.body.token || '').trim()
        const user = await User.findOne({
            emailChangeTokenHash: hashToken(token),
            emailChangeExpiresAt: { $gt: new Date() },
        }).select('+emailChangeTokenHash +emailChangeExpiresAt +pendingEmail')

        if (!user) throw createError.BadRequest('Invalid or expired email change token')
        assertEmailChangeToken(user, token)

        const nextEmail = normalizeEmail(user.pendingEmail)
        const taken = await User.findOne({
            email: nextEmail,
            _id: { $ne: user._id },
        })
        if (taken) throw createError.Conflict(`${nextEmail} is already registered`)

        await User.updateOne(
            { _id: user._id },
            {
                $set: {
                    email: nextEmail,
                    lastActiveAt: new Date(),
                    ...clearEmailChangeFields(),
                },
            }
        )

        // JWT aud is user id (not email); refresh session cookies when caller is logged in.
        if (req.cookies?.refreshToken || req.headers?.authorization) {
            try {
                const accessToken = await signAccessToken(user.id)
                const refreshToken = await signRefreshToken(user.id)
                setAuthCookies(res, { accessToken, refreshToken })
            } catch (_) {
                // Token reissue is best-effort for unauthenticated confirm links.
            }
        }

        res.send({
            ok: true,
            email: nextEmail,
            message: 'Email updated.',
        })
    })
)


router.post(
    '/verifyIdentity',
    verifyAccessToken,
    authLimiter,
    validate(verifyIdentitySchema),
    asyncHandler(async (req, res) => {
        const user = await User.findById(req.user._id)
        if (!user) throw createError.NotFound('User not found')

        if (user.isVerified) {
            return res.send({
                ok: true,
                isVerified: true,
                identityVerifiedAt: user.identityVerifiedAt || null,
                verificationStatus: 'complete',
                message: 'Identity already verified.',
            })
        }

        const identityVerifiedAt = new Date()
        await User.updateOne(
            { _id: user._id },
            {
                $set: {
                    isVerified: true,
                    identityVerifiedAt,
                    lastActiveAt: new Date(),
                },
            }
        )

        res.send({
            ok: true,
            isVerified: true,
            identityVerifiedAt,
            verificationStatus: 'complete',
            source: req.body.source || 'settings',
            message: 'Identity verified.',
        })
    })
)

router.delete('/logout', asyncHandler(async (req, res) => {
    clearAuthCookies(res)
    res.send({ ok: true })
}))

module.exports = router;
