const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs')
const createError = require('http-errors')
const User = require('../models/userModels')
const { registerSchema, loginSchema, surveySchema } = require('../helpers/validationSchema')
const { signAccessToken, signRefreshToken, verifyRefreshToken, verifyAccessToken } = require('../helpers/jwtHelper')
const { setAuthCookies, clearAuthCookies } = require('../helpers/authCookies')
const { normalizeUsername, hasSlimOnboardingComplete } = require('../helpers/onboarding')
const rateLimit = require('express-rate-limit')
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')

const INVALID_PASSWORD_HASH = '$2b$10$GLptjUGYMNtH2g.24SmKZeFYMqfqeDQWd2Gk5abek8xHJkd3jwy3W'

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res, next, options) => {
        req.log?.warn({ path: req.originalUrl }, 'auth rate limit exceeded')
        res.status(options.statusCode).send({
            error: {
                status: options.statusCode,
                message: 'Too many attempts, please try again in 15 minutes.',
                requestId: req.id,
            },
        })
    },
})

async function touchLastActive(userId) {
    await User.updateOne({ _id: userId }, { $set: { lastActiveAt: new Date() } })
}

router.get('/me', verifyAccessToken, asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id).select('-password')
    if (!user) throw createError.NotFound('User not found')
    res.send({
        user: {
            id: user._id,
            email: user.email,
            username: user.username,
            phone: user.phone,
            name: user.name,
            gender: user.gender,
            roomsMode: user.roomsMode,
            lastActiveAt: user.lastActiveAt,
            isOnboarded: user.isOnboarded,
        },
    })
}))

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
    if (!user) {
        await bcrypt.compare(req.body.password, INVALID_PASSWORD_HASH)
        throw createError.Unauthorized('Invalid email or password')
    }
    const isMatch = await user.isValidPassword(req.body.password)
    if (!isMatch) throw createError.Unauthorized('Invalid email or password')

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

    const existingUser = await User.findById(req.user._id)
    if (!existingUser) throw createError.NotFound('User not found')

    const mergedProfile = {
        ...existingUser.toObject(),
        ...allowedFields,
    }

    if (hasSlimOnboardingComplete(mergedProfile)) {
        allowedFields.isOnboarded = true
    }

    allowedFields.lastActiveAt = new Date()

    const updated = await User.updateOne(
        { _id: req.user._id },
        { $set: allowedFields }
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

router.delete('/logout', asyncHandler(async (req, res) => {
    clearAuthCookies(res)
    res.send({ ok: true })
}))

module.exports = router;
