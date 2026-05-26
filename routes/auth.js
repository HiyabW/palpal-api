const express = require('express');
const router = express.Router();
const createError = require('http-errors')
const User = require('../models/userModels')
const { registerSchema, loginSchema } = require('../helpers/validationSchema')
const { signAccessToken, signRefreshToken, verifyRefreshToken, verifyAccessToken } = require('../helpers/jwtHelper')
const { setAuthCookies, clearAuthCookies } = require('../helpers/authCookies')
const rateLimit = require('express-rate-limit')
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { status: 429, message: 'Too many attempts, please try again in 15 minutes.' } }
})

router.post('/', asyncHandler(async (req, res, next) => {
    console.log("here")
    res.send("auth landing route")
}))

router.get('/me', verifyAccessToken, asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id).select('-password')
    if (!user) throw createError.NotFound('User not found')
    res.send({
        user: {
            id: user._id,
            email: user.email,
            name: user.name,
            gender: user.gender,
            isOnboarded: user.isOnboarded,
        },
    })
}))

router.post('/register', authLimiter, validate(registerSchema), asyncHandler(async (req, res, next) => {
    const doesExist = await User.findOne({ email: req.body.email })
    if (doesExist) throw createError.Conflict(`${req.body.email} is already registered`)

    const user = new User(req.body)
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

    const gender = user?.gender
    const id = user?._id

    const accessToken = await signAccessToken(user.id)
    const refreshToken = await signRefreshToken(user.id)

    setAuthCookies(res, { accessToken, refreshToken })

    res.send({ gender, id })
}))

router.post('/survey', verifyAccessToken, asyncHandler(async (req, res, next) => {
    const {
        name,
        phone,
        age,
        gender,
        genderPreferences,
        agePreferences,
        budget,
        city,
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
        name,
        phone,
        age,
        gender,
        genderPreferences,
        agePreferences,
        budget,
        city,
        cleanlinessPreferences,
        guestPreferences,
        leaseType,
        petPreferences,
        smokerPreferences,
        bio,
        expectedMoveOut,
        hobbies,
    }

    const updated = await User.updateOne(
        { _id: req.user._id },
        { $set: allowedFields }
    )

    res.send({ updated })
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
