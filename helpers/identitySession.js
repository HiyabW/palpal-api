/**
 * @fileoverview Identity verification flow on Stripe Identity, limited to one check per user and
 * a shared beta budget of sessions.
 */

const createError = require('http-errors')
const User = require('../models/userModels')
const { IdentityBudget, IdentityCheck } = require('../models/identityCheck')
const {
    IDENTITY_BETA_SESSION_LIMIT,
    createVerificationSession,
    identityReturnUrl,
    retrieveVerificationSession,
} = require('./stripeIdentity')

/**
 * Atomically consumes one slot from the beta budget.
 * @returns The updated budget, or null when the budget is used up.
 */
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

/**
 * Returns a slot to the beta budget after a failed session start.
 * @returns Resolves when released.
 */
async function releaseIdentitySlot() {
    await IdentityBudget.updateOne(
        { _id: 'beta', consumed: { $gt: 0 } },
        { $inc: { consumed: -1 } }
    )
}

/**
 * Marks a user as identity-verified (idempotent).
 * @param userId - User id.
 * @returns The verification result sent to the client.
 */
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

/**
 * Starts or resumes a user's verification session. Verified users get their status; a user with
 * an existing session gets its link (or is marked verified); new sessions consume a beta slot.
 * @param user - Signed-in user document.
 * @returns The verification status or the Stripe link to open.
 * @throws {import('http-errors').HttpError} 409 when the user's one check is used, 403 when the
 * beta budget is gone, 502 when Stripe returns no link.
 */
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

/**
 * Applies a Stripe `identity.verification_session.verified` webhook to the matching user.
 * @param event - Verified Stripe event.
 * @returns Resolves once handled; unrelated or mismatched events are ignored.
 */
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
