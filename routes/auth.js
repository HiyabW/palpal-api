/**
 * @fileoverview Auth and account routes: register/login/refresh/logout, onboarding survey,
 * profile edits, phone/email/identity/social verification, settings and account deletion.
 */

const express = require('express');
const router = express.Router();
const createError = require('http-errors')
const User = require('../models/userModels')
const {
    registerSchema,
    loginSchema,
    ssoSignInSchema,
    surveySchema,
    profilePatchSchema,
    verifyIdentitySchema,
    phoneSendCodeSchema,
    phoneVerifyCodeSchema,
    changePasswordSchema,
    deleteAccountSchema,
    changeEmailSchema,
    confirmEmailChangeSchema,
    instagramBioStartSchema,
    socialHandleSchema,
    integrationLinkSchema,
} = require('../helpers/validationSchema')
const { signAccessToken, signRefreshToken, verifyRefreshToken, verifyAccessToken } = require('../helpers/jwtHelper')
const { createSubscriberTokenRequest } = require('../helpers/realtime')
const {
    setAuthCookies,
    clearAuthCookies,
    isNativeClient,
    nativeTokenFields,
} = require('../helpers/authCookies')
const {
    REQUIRED_SIGNUP_PROMPT_ID,
    getPromptCatalogPublic,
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
const {
    findUserByLoginIdentifier,
    syntheticEmailForPhone,
} = require('../helpers/authIdentity')
const { assertPhoneAvailable } = require('../helpers/uniquePhone')
const { deleteAccountData } = require('../helpers/deleteAccount')
const { applyProfileUpdate } = require('../helpers/profileUpdate')
const { listProfileImages, syncProfileImages } = require('../helpers/syncProfileImages')
const { normalizeUsername } = require('../helpers/onboarding')
const asyncHandler = require('../helpers/asyncHandler')
const { verifyStripeSignature } = require('../helpers/stripeIdentity')
const { applyIdentityEvent, startIdentitySession } = require('../helpers/identitySession')
const {
    assertOAuthProvider,
    assertProvider,
    buildAuthorizeUrl,
    completeOAuthCallback,
    disconnectProvider,
    isSocialHandleAvailable,
    publicSocialConnections,
    refreshInstagramFeedSnapshot,
    setSocialHandle,
    startInstagramBioChallenge,
    verifyInstagramBioChallenge,
} = require('../helpers/socialOAuth')
const { publicSsoConfig, verifySsoIdToken } = require('../helpers/ssoVerify')
const { connectIntegration, hubProviders, removeIntegration } = require('../helpers/integrations')
const { findOrCreateSsoUser, linkSsoToUser } = require('../helpers/ssoAccount')
const { markActive } = require('../helpers/activity')
const { signupPrefill } = require('../helpers/signupPrefill')
const { EVENTS, publicAnalyticsConfig, track } = require('../helpers/analytics')
const validate = require('../helpers/validate')
const { authLimiter, phoneVerifyLimiter } = require('../helpers/rateLimit')

/**
 * Records a new account. The sign-up method also becomes a person property for breakdowns.
 * @param userId - New user's id.
 * @param method - `phone`, `google` or `apple`.
 */
function trackSignUp(userId, method) {
    track({
        distinctId: userId,
        event: EVENTS.SIGNED_UP,
        properties: { method },
        setOnce: { signup_method: method, signed_up_at: new Date().toISOString() },
    })
}

/**
 * Stamps the user's lastActiveAt with the current time.
 * @param userId - User id.
 * @returns Resolves once saved.
 */
async function touchLastActive(userId) {
    await User.updateOne({ _id: userId }, { $set: { lastActiveAt: new Date() } })
}

router.get('/prompt-catalog', asyncHandler(async (req, res) => {
    res.send({
        prompts: getPromptCatalogPublic(),
        requiredPromptId: REQUIRED_SIGNUP_PROMPT_ID,
    })
}))

router.get(
    '/username/available',
    verifyAccessToken,
    asyncHandler(async (req, res) => {
        const raw = String(req.query.username || '').trim()
        if (!raw) throw createError.BadRequest('Username is required')

        const normalizedUsername = normalizeUsername(raw)
        if (!/^[a-z0-9_]{3,30}$/.test(normalizedUsername)) {
            throw createError.BadRequest(
                'Username must be 3-30 characters (letters, numbers, underscores)'
            )
        }

        const taken = await User.findOne({
            username: normalizedUsername,
            _id: { $ne: req.user._id },
        }).select('_id')

        res.send({ available: !taken, username: normalizedUsername })
    })
)

router.get('/realtimeToken', verifyAccessToken, asyncHandler(async (req, res) => {
    const tokenRequest = await createSubscriberTokenRequest(req.user._id)
    if (!tokenRequest) throw createError.ServiceUnavailable('Realtime is not configured')
    res.set('Cache-Control', 'no-store')
    res.send(tokenRequest)
}))

router.get('/me', verifyAccessToken, asyncHandler(async (req, res) => {
    await markActive(req.user._id)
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
            genderPreferences: user.genderPreferences || [],
            agePreferences: user.agePreferences || [],
            city: user.city || [],
            neighborhoodId: user.neighborhoodId || '',
            neighborhood: user.neighborhood || '',
            roomsMode: user.roomsMode,
            lastActiveAt: user.lastActiveAt,
            isOnboarded: user.isOnboarded,
            prompts: user.prompts || [],
            bio: user.bio || '',
            bioGenerated: user.bioGenerated === true,
            isVerified: Boolean(user.isVerified),
            verifiedOnly: user.verifiedOnly === true,
            identityVerifiedAt: user.identityVerifiedAt || null,
            verificationStatus: user.isVerified ? 'complete' : 'incomplete',
            instagram: user.instagram || '',
            twitter: user.twitter || '',
            tiktok: user.tiktok || '',
            socialConnections: publicSocialConnections(user),
            theme: user.theme === 'light' ? 'light' : 'dark',
        },
    })
}))

router.post('/theme', verifyAccessToken, asyncHandler(async (req, res) => {
    const theme = req.body?.theme
    if (theme !== 'dark' && theme !== 'light') {
        throw createError.BadRequest('Theme must be dark or light')
    }
    const updated = await User.updateOne(
        { _id: req.user._id },
        { $set: { theme, lastActiveAt: new Date() } }
    )
    if (!updated.matchedCount) throw createError.NotFound('User not found')
    res.send({ theme })
}))

router.post(
    '/phone/send-code',
    verifyAccessToken,
    phoneVerifyLimiter,
    validate(phoneSendCodeSchema),
    asyncHandler(async (req, res) => {
        const phone = normalizePhoneDigits(req.body.phone)
        await assertPhoneAvailable(phone, req.user._id)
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
        await assertPhoneAvailable(phone, req.user._id)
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

router.post('/register', authLimiter, validate(registerSchema), asyncHandler(async (req, res) => {
    const phone = normalizePhoneDigits(req.body.phone)
    await assertPhoneAvailable(phone)

    const email = req.body.email
        ? normalizeEmail(req.body.email)
        : syntheticEmailForPhone(phone)

    if (req.body.email) {
        const doesExist = await User.findOne({ email })
        if (doesExist) throw createError.Conflict(`${email} is already registered`)
    }

    const { password, name } = req.body
    const user = new User({
        email,
        password,
        phone,
        name,
        lastActiveAt: new Date(),
    })
    const savedUser = await user.save()
    trackSignUp(savedUser._id, 'phone')
    const accessToken = await signAccessToken(savedUser.id)
    const refreshToken = await signRefreshToken(savedUser.id)

    setAuthCookies(res, { accessToken, refreshToken })

    res.send({ id: savedUser._id, ...nativeTokenFields(req, { accessToken, refreshToken }) })
}))

router.post('/login', authLimiter, validate(loginSchema), asyncHandler(async (req, res) => {
    const identifier = req.body.login || req.body.email
    const user = await findUserByLoginIdentifier(identifier)
    if (!user) throw createError.NotFound('User Not Registered')
    const isMatch = await user.isValidPassword(req.body.password)
    if (!isMatch) throw createError.Unauthorized('Username/password not valid')

    await touchLastActive(user._id)
    track({ distinctId: user._id, event: EVENTS.LOGGED_IN, properties: { method: 'password' } })

    const gender = user?.gender
    const id = user?._id
    const isOnboarded = user?.isOnboarded

    const accessToken = await signAccessToken(user.id)
    const refreshToken = await signRefreshToken(user.id)

    setAuthCookies(res, { accessToken, refreshToken })

    res.send({ gender, id, isOnboarded, ...nativeTokenFields(req, { accessToken, refreshToken }) })
}))

router.get('/sso/config', (req, res) => {
    res.send(publicSsoConfig())
})

router.get('/analytics/config', (req, res) => {
    res.set('Cache-Control', 'public, max-age=300')
    res.send(publicAnalyticsConfig())
})

router.post('/sso', authLimiter, validate(ssoSignInSchema), asyncHandler(async (req, res) => {
    const { provider, idToken, nonce, name } = req.body
    const identity = await verifySsoIdToken(provider, idToken, nonce)
    const { user, created } = await findOrCreateSsoUser(provider, identity, name)

    await touchLastActive(user._id)
    if (created) trackSignUp(user._id, provider)
    else track({ distinctId: user._id, event: EVENTS.LOGGED_IN, properties: { method: provider } })

    const accessToken = await signAccessToken(user.id)
    const refreshToken = await signRefreshToken(user.id)

    setAuthCookies(res, { accessToken, refreshToken })

    res.send({
        id: user._id,
        gender: user.gender,
        isOnboarded: user.isOnboarded,
        created,
        ...nativeTokenFields(req, { accessToken, refreshToken }),
    })
}))

router.post('/sso/link', verifyAccessToken, authLimiter, validate(ssoSignInSchema), asyncHandler(async (req, res) => {
    const { provider, idToken, nonce } = req.body
    const identity = await verifySsoIdToken(provider, idToken, nonce)
    res.send(await linkSsoToUser(req.user._id, provider, identity))
}))

router.post('/prefill', verifyAccessToken, asyncHandler(async (req, res) => {
    res.send(await signupPrefill(req.user._id))
}))

router.post('/survey', verifyAccessToken, validate(surveySchema), asyncHandler(async (req, res) => {
    const { updated, isOnboarded } = await applyProfileUpdate(req.user._id, req.body)
    res.send({ updated, isOnboarded })
}))

router.patch('/profile', verifyAccessToken, validate(profilePatchSchema), asyncHandler(async (req, res) => {
    const { images, ...profileFields } = req.body
    const hasProfileFields = Object.keys(profileFields).length > 0

    let user
    let isOnboarded
    let updated

    if (hasProfileFields) {
        ;({ user, isOnboarded, updated } = await applyProfileUpdate(req.user._id, profileFields))
    } else {
        user = await User.findById(req.user._id).select('-password')
        if (!user) throw createError.NotFound('User not found')
        isOnboarded = Boolean(user.isOnboarded)
        updated = {
            acknowledged: true,
            matchedCount: 1,
            modifiedCount: 0,
            upsertedCount: 0,
            upsertedId: null,
        }
        await touchLastActive(req.user._id)
        user = await User.findById(req.user._id).select('-password')
    }

    let imageDocs
    if (Object.prototype.hasOwnProperty.call(req.body, 'images')) {
        imageDocs = await syncProfileImages(req.user._id, images)
    } else {
        imageDocs = await listProfileImages(req.user._id)
    }

    const userPayload = user.toJSON()
    if (
        Object.prototype.hasOwnProperty.call(req.body, 'pinterestBoardUrl') &&
        !userPayload.pinterestBoard
    ) {
        userPayload.pinterestBoard = null
    }

    res.send({
        updated,
        isOnboarded,
        user: userPayload,
        images: imageDocs.map((doc) => ({
            image: doc.image,
            order: doc.order,
        })),
    })
}))

router.get('/integrations/config', (req, res) => {
    res.set('Cache-Control', 'public, max-age=300')
    res.send({ providers: hubProviders() })
})

router.put(
    '/integrations/:provider',
    verifyAccessToken,
    validate(integrationLinkSchema),
    asyncHandler(async (req, res) => {
        const user = await connectIntegration(req.user._id, req.params.provider, req.body.url)
        res.send({ user: user.toJSON() })
    })
)

router.delete('/integrations/:provider', verifyAccessToken, asyncHandler(async (req, res) => {
    const user = await removeIntegration(req.user._id, req.params.provider)
    res.send({ user: user.toJSON() })
}))

router.post('/refreshToken', asyncHandler(async (req, res) => {
    const refreshToken = req.cookies?.refreshToken
        || (isNativeClient(req) ? req.body?.refreshToken : null)
    if (!refreshToken) throw createError.Unauthorized('No refresh token')
    const userId = await verifyRefreshToken(refreshToken)
    await markActive(userId)

    const accessToken = await signAccessToken(userId)
    const newRefreshToken = await signRefreshToken(userId)

    setAuthCookies(res, { accessToken, refreshToken: newRefreshToken })

    res.send({
        ok: true,
        ...nativeTokenFields(req, { accessToken, refreshToken: newRefreshToken }),
    })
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
    '/identity/session',
    verifyAccessToken,
    authLimiter,
    asyncHandler(async (req, res) => {
        const user = await User.findById(req.user._id)
        if (!user) throw createError.NotFound('User not found')
        const result = await startIdentitySession(user)
        res.send(result)
    })
)

router.post(
    '/stripe/webhook',
    asyncHandler(async (req, res) => {
        const payload = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : ''
        if (!payload) throw createError.BadRequest('Expected a raw webhook body')
        const valid = verifyStripeSignature(
            payload,
            req.get('stripe-signature'),
            process.env.STRIPE_WEBHOOK_SECRET
        )
        if (!valid) throw createError.BadRequest('Invalid Stripe signature')
        await applyIdentityEvent(JSON.parse(payload))
        res.send({ received: true })
    })
)

router.post(
    '/verifyIdentity',
    verifyAccessToken,
    authLimiter,
    validate(verifyIdentitySchema),
    asyncHandler(async () => {
        throw createError.BadRequest('Identity is confirmed by Stripe.')
    })
)

router.get(
    '/social/:provider/start',
    verifyAccessToken,
    authLimiter,
    asyncHandler(async (req, res) => {
        const provider = assertOAuthProvider(req.params.provider)
        const { url } = buildAuthorizeUrl(provider, { userId: req.user._id })
        res.send({ url, provider })
    })
)

router.get(
    '/social/:provider/callback',
    asyncHandler(async (req, res) => {
        const provider = assertOAuthProvider(req.params.provider)
        const location = await completeOAuthCallback({
            provider,
            code: req.query.code,
            state: req.query.state,
            error: req.query.error,
            errorDescription: req.query.error_description,
        })
        res.redirect(302, location)
    })
)

router.get(
    '/social/:provider/handle/available',
    verifyAccessToken,
    asyncHandler(async (req, res) => {
        const result = await isSocialHandleAvailable(
            req.user._id,
            req.params.provider,
            req.query.handle
        )
        res.send(result)
    })
)

router.put(
    '/social/:provider/handle',
    verifyAccessToken,
    authLimiter,
    validate(socialHandleSchema),
    asyncHandler(async (req, res) => {
        const provider = assertProvider(req.params.provider)
        const user = await setSocialHandle(req.user._id, provider, req.body.handle)
        res.send({
            ok: true,
            provider,
            user: {
                id: user._id,
                instagram: user.instagram || '',
                twitter: user.twitter || '',
                tiktok: user.tiktok || '',
                socialConnections: publicSocialConnections(user),
            },
        })
    })
)

router.post(
    '/social/instagram/bio/start',
    verifyAccessToken,
    authLimiter,
    validate(instagramBioStartSchema),
    asyncHandler(async (req, res) => {
        const result = await startInstagramBioChallenge(req.user._id, req.body.handle)
        res.send({ ok: true, ...result })
    })
)

router.post(
    '/social/instagram/bio/verify',
    verifyAccessToken,
    authLimiter,
    asyncHandler(async (req, res) => {
        const user = await verifyInstagramBioChallenge(req.user._id)
        res.send({
            ok: true,
            user: {
                id: user._id,
                instagram: user.instagram || '',
                twitter: user.twitter || '',
                tiktok: user.tiktok || '',
                socialConnections: publicSocialConnections(user),
            },
        })
    })
)

router.post(
    '/social/instagram/bio/refresh-snapshot',
    verifyAccessToken,
    authLimiter,
    asyncHandler(async (req, res) => {
        const user = await refreshInstagramFeedSnapshot(req.user._id)
        res.send({
            ok: true,
            user: {
                id: user._id,
                instagram: user.instagram || '',
                twitter: user.twitter || '',
                tiktok: user.tiktok || '',
                socialConnections: publicSocialConnections(user),
            },
        })
    })
)

router.delete(
    '/social/:provider',
    verifyAccessToken,
    authLimiter,
    asyncHandler(async (req, res) => {
        const provider = assertProvider(req.params.provider)
        const user = await disconnectProvider(req.user._id, provider)
        res.send({
            ok: true,
            provider,
            user: {
                id: user._id,
                instagram: user.instagram || '',
                twitter: user.twitter || '',
                tiktok: user.tiktok || '',
                socialConnections: publicSocialConnections(user),
            },
        })
    })
)

router.delete('/logout', asyncHandler(async (req, res) => {
    clearAuthCookies(res)
    res.send({ ok: true })
}))

module.exports = router;
