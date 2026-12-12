/**
 * @fileoverview Finds, links or creates the PadPal account for a verified Apple/Google identity.
 */
const crypto = require('crypto')
const User = require('../models/userModels')

/**
 * Unique placeholder email for SSO accounts without a usable email.
 * @param {string} provider
 * @returns {string}
 */
function syntheticEmailForSso(provider) {
    return `sso.${provider}.${crypto.randomBytes(6).toString('hex')}@users.padpal.local`
}

/**
 * Find the user for a verified SSO identity, linking by verified email or creating one.
 * @param {'apple'|'google'} provider
 * @param {{ sub: string, email: string|null, emailVerified: boolean, name: string }} identity
 * @param {string} [displayName] name the client got from the provider (Apple sends it once)
 * @returns {Promise<{ user: import('mongoose').Document, created: boolean }>}
 */
async function findOrCreateSsoUser(provider, identity, displayName) {
    const linked = await User.findOne({
        ssoAccounts: { $elemMatch: { provider, sub: identity.sub } },
    })
    if (linked) return { user: linked, created: false }

    const ssoAccount = { provider, sub: identity.sub, email: identity.email, linkedAt: new Date() }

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
