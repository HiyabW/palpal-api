/**
 * @fileoverview Finds, links or creates the PadPal account for a verified Apple/Google identity.
 * An SSO identity never creates a second account for an email that is already in use, and
 * never takes over a password account on email alone (PadPal does not verify emails yet).
 */
const crypto = require('crypto')
const createError = require('http-errors')
const User = require('../models/userModels')

const SSO_ACCOUNT_EXISTS = 'SSO_ACCOUNT_EXISTS'

/**
 * Unique placeholder email for SSO accounts without a usable email.
 * @param provider - `apple` or `google`.
 * @returns A unique `@users.padpal.local` address.
 */
function syntheticEmailForSso(provider) {
    return `sso.${provider}.${crypto.randomBytes(6).toString('hex')}@users.padpal.local`
}

/**
 * Builds the `ssoAccounts` entry stored for an identity.
 * @param provider - `apple` or `google`.
 * @param identity - Verified `{ sub, email, picture }` from the token.
 * @returns The subdocument to push.
 */
function ssoAccountEntry(provider, identity) {
    return {
        provider,
        sub: identity.sub,
        email: identity.email,
        picture: identity.picture || null,
        linkedAt: new Date(),
    }
}

/**
 * Whether an account's email was itself proven by a provider-verified SSO sign-in,
 * which makes it safe to link another verified provider with the same email.
 * @param user - User with `ssoAccounts` selected.
 * @param email - Lowercased email from the new identity.
 * @returns True when an existing linked provider vouched for this email.
 */
function emailProvenBySso(user, email) {
    return (user.ssoAccounts || []).some((account) => account.email === email)
}

/**
 * Error telling the client to log in with the password once so the identity can be linked.
 * @returns A 409 http-error with `code` SSO_ACCOUNT_EXISTS.
 */
function accountExistsError() {
    return createError(409, 'This email already has a PadPal account. Log in with your password once to connect it.', {
        code: SSO_ACCOUNT_EXISTS,
    })
}

/**
 * Find the user for a verified SSO identity, linking or creating one. Never creates a
 * duplicate for an email in use: a match the identity can't safely claim throws a 409.
 * @param provider - `apple` or `google`.
 * @param identity - Verified `{ sub, email, emailVerified, name, picture }` from the token.
 * @param displayName - Name the client got from the provider (Apple sends it once).
 * @returns `{ user, created }`.
 * @throws {import('http-errors').HttpError} 409 SSO_ACCOUNT_EXISTS when the email belongs to another account.
 */
async function findOrCreateSsoUser(provider, identity, displayName) {
    const linked = await User.findOne({
        ssoAccounts: { $elemMatch: { provider, sub: identity.sub } },
    })
    if (linked) return { user: linked, created: false }

    const ssoAccount = ssoAccountEntry(provider, identity)

    if (identity.email) {
        const byEmail = await User.findOne({ email: identity.email }).select('+ssoAccounts')
        if (byEmail) {
            if (identity.emailVerified && emailProvenBySso(byEmail, identity.email)) {
                await User.updateOne({ _id: byEmail._id }, { $push: { ssoAccounts: ssoAccount } })
                return { user: byEmail, created: false }
            }
            throw accountExistsError()
        }
    }

    const user = new User({
        email: identity.email && identity.emailVerified ? identity.email : syntheticEmailForSso(provider),
        password: crypto.randomBytes(32).toString('hex'),
        name: (displayName || identity.name || '').trim(),
        ssoAccounts: [ssoAccount],
        lastActiveAt: new Date(),
    })
    await user.save()
    return { user, created: true }
}

/**
 * Links a verified SSO identity to the signed-in account (after a password log-in).
 * @param userId - Signed-in user's id.
 * @param provider - `apple` or `google`.
 * @param identity - Verified `{ sub, email, picture }` from the token.
 * @returns `{ linked: true }`.
 * @throws {import('http-errors').HttpError} 409 when the identity already belongs to another account.
 */
async function linkSsoToUser(userId, provider, identity) {
    const owner = await User.findOne({
        ssoAccounts: { $elemMatch: { provider, sub: identity.sub } },
    }).select('_id')
    if (owner && String(owner._id) !== String(userId)) {
        throw createError.Conflict('That account is already connected to a different PadPal account')
    }
    if (!owner) {
        await User.updateOne({ _id: userId }, { $push: { ssoAccounts: ssoAccountEntry(provider, identity) } })
    }
    return { linked: true }
}

module.exports = { SSO_ACCOUNT_EXISTS, findOrCreateSsoUser, linkSsoToUser }
