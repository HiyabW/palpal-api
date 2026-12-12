/**
 * @fileoverview Finds, links or creates the PadPal account for a verified Apple/Google identity.
 */
const crypto = require('crypto')
const User = require('../models/userModels')

/**
 * Unique placeholder email for SSO accounts without a usable email.
 * @param provider - `apple` or `google`.
 * @returns A unique `@users.padpal.local` address.
 */
function syntheticEmailForSso(provider) {
    return `sso.${provider}.${crypto.randomBytes(6).toString('hex')}@users.padpal.local`
}

/**
 * Find the user for a verified SSO identity, linking by verified email or creating one.
 * @param provider - `apple` or `google`.
 * @param identity - Verified `{ sub, email, emailVerified, name, picture }` from the token.
 * @param displayName - Name the client got from the provider (Apple sends it once).
 * @returns `{ user, created }`.
 */
async function findOrCreateSsoUser(provider, identity, displayName) {
    const linked = await User.findOne({
        ssoAccounts: { $elemMatch: { provider, sub: identity.sub } },
    })
    if (linked) return { user: linked, created: false }

    const ssoAccount = {
        provider,
        sub: identity.sub,
        email: identity.email,
        picture: identity.picture || null,
        linkedAt: new Date(),
    }

    if (identity.email && identity.emailVerified) {
        const byEmail = await User.findOne({ email: identity.email })
        if (byEmail) {
            await User.updateOne({ _id: byEmail._id }, { $push: { ssoAccounts: ssoAccount } })
            return { user: byEmail, created: false }
        }
    }

    const emailTaken = identity.email
        ? await User.exists({ email: identity.email })
        : true
    const user = new User({
        email: emailTaken ? syntheticEmailForSso(provider) : identity.email,
        password: crypto.randomBytes(32).toString('hex'),
        name: (displayName || identity.name || '').trim(),
        ssoAccounts: [ssoAccount],
        lastActiveAt: new Date(),
    })
    await user.save()
    return { user, created: true }
}

module.exports = { findOrCreateSsoUser }
