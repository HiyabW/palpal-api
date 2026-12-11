const createError = require('http-errors')
const User = require('../models/userModels')
const { IdentityBudget, IdentityCheck } = require('../models/identityCheck')
const {
    IDENTITY_BETA_SESSION_LIMIT,
    createVerificationSession,
    identityReturnUrl,
    retrieveVerificationSession,
} = require('./stripeIdentity')

async function reserveIdentitySlot() {
    await IdentityBudget.updateOne(
        { _id: 'beta' },
        { $setOnInsert: { consumed: 0 } },
        { upsert: true }
    )
    return IdentityBudget.findOneAndUpdate(
        { _id: 'beta', consumed: { $lt: IDENTITY_BETA_SESSION_LIMIT } },
        { $inc: { consumed: 1 } },
        { new: true }
    )
}

async function releaseIdentitySlot() {
    await IdentityBudget.updateOne(
        { _id: 'beta', consumed: { $gt: 0 } },
        { $inc: { consumed: -1 } }
    )
}

async function markVerified(userId) {
    const identityVerifiedAt = new Date()
    await User.updateOne(
        { _id: userId, isVerified: { $ne: true } },
        {
            $set: {
                isVerified: true,
                identityVerifiedAt,
                lastActiveAt: identityVerifiedAt,
            },
        }
    )
    const user = await User.findById(userId).select('isVerified identityVerifiedAt')
    return {
        ok: true,
        isVerified: true,
        identityVerifiedAt: user?.identityVerifiedAt || identityVerifiedAt,
        verificationStatus: 'complete',
    }
}

async function startIdentitySession(user) {
    if (user.isVerified) {
        return {
            ok: true,
            isVerified: true,
            identityVerifiedAt: user.identityVerifiedAt || null,
            verificationStatus: 'complete',
        }
    }

    const existing = await IdentityCheck.findOne({ userId: user._id })
    if (existing) {
        const session = await retrieveVerificationSession(existing.sessionId)
        if (session.status === 'verified') return markVerified(user._id)
        if (session.url && session.status !== 'canceled') {
            return { ok: true, url: session.url, status: session.status }
        }
        throw createError(409, 'This account already used its identity check.')
    }

    const reserved = await reserveIdentitySlot()
    if (!reserved) {
        throw createError(403, 'Identity checks are paused for beta.')
    }

    try {
        const session = await createVerificationSession({
            userId: user._id,
            returnUrl: identityReturnUrl(),
        })
        if (!session?.id || !session?.url) {
            throw createError(502, 'Stripe did not return a verification link.')
        }
        await IdentityCheck.create({ userId: user._id, sessionId: session.id })
        return { ok: true, url: session.url, status: session.status || 'requires_input' }
    } catch (error) {
        await releaseIdentitySlot()
        throw error
    }
}

async function applyIdentityEvent(event) {
    const session = event?.data?.object
    if (!session?.id) return
    if (event.type !== 'identity.verification_session.verified') return
    if (session.status !== 'verified') return

    const check = await IdentityCheck.findOne({ sessionId: session.id })
    if (!check) return
    const metadataUserId = session.metadata?.userId
    if (metadataUserId && String(check.userId) !== String(metadataUserId)) return
    await markVerified(check.userId)
}

module.exports = {
    startIdentitySession,
    applyIdentityEvent,
    reserveIdentitySlot,
}
