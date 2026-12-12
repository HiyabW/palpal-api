/**
 * @fileoverview Integration hub: which apps are offered, the apps-per-card limit (MAX_CARD_INTEGRATIONS), and
 * connecting or removing an app on a user (the Pinterest board counts toward the limit).
 */

const createError = require('http-errors')
const User = require('../models/userModels')
const { READERS } = require('./integrationReaders')

/** Apps a card can show at once, the Pinterest board included. */
const MAX_CARD_INTEGRATIONS = 3

/** Hub order. Pinterest saves through PATCH /auth/profile, the rest through /auth/integrations. */
const HUB_ORDER = ['steam', 'pinterest', 'spotify', 'appleMusic', 'letterboxd', 'goodreads', 'youtube', 'strava']

/**
 * Whether Apple Music is offered (same opt-in pattern as SSO_APPLE_ENABLED).
 * @returns True when APPLE_MUSIC_ENABLED is 1/true/yes.
 */
function appleMusicEnabled() {
    const raw = String(process.env.APPLE_MUSIC_ENABLED || '').trim().toLowerCase()
    return raw === '1' || raw === 'true' || raw === 'yes'
}

/**
 * Apps the hub offers, in order.
 * @returns Provider ids.
 */
function hubProviders() {
    return HUB_ORDER.filter((id) => id !== 'appleMusic' || appleMusicEnabled())
}

/**
 * Whether a provider can be connected through /auth/integrations.
 * @param provider - Provider id from the route.
 * @returns True for offered, non-Pinterest providers.
 */
function isLinkProvider(provider) {
    return provider !== 'pinterest' && hubProviders().includes(provider) && Boolean(READERS[provider])
}

/**
 * How many apps a user shows on their card.
 * @param user - User document or plain object.
 * @param except - Provider to leave out of the count (the one being replaced).
 * @returns The count, Pinterest board included.
 */
function cardIntegrationCount(user, except = null) {
    const linked = (Array.isArray(user?.integrations) ? user.integrations : []).filter(
        (entry) => entry?.provider && entry.provider !== except
    ).length
    const pinterest = user?.pinterestBoard?.url && except !== 'pinterest' ? 1 : 0
    return linked + pinterest
}

/**
 * Throws when adding one more app would go over the card limit.
 * @param user - User document.
 * @param provider - Provider being added or replaced.
 * @throws {import('http-errors').HttpError} 409 when the card is full.
 */
function assertCardHasRoom(user, provider) {
    if (cardIntegrationCount(user, provider) >= MAX_CARD_INTEGRATIONS) {
        throw createError.Conflict(
            `Your card already shows ${MAX_CARD_INTEGRATIONS} apps. Remove one to add another.`
        )
    }
}

/**
 * Reads a pasted link and saves the snapshot on the user, replacing that app's previous one.
 * @param userId - Signed-in user id.
 * @param provider - Hub app.
 * @param url - Pasted link.
 * @returns The updated user without the password.
 * @throws {import('http-errors').HttpError} 404 for unknown apps, 409 when full, 400 for bad links.
 */
async function connectIntegration(userId, provider, url) {
    if (!isLinkProvider(provider)) throw createError.NotFound('That app is not in the hub.')
    const user = await User.findById(userId)
    if (!user) throw createError.NotFound('User not found')
    assertCardHasRoom(user, provider)
    const snapshot = await READERS[provider](url)
    const entry = { provider, ...snapshot, fetchedAt: new Date() }
    const others = (user.integrations || []).filter((item) => item.provider !== provider)
    user.integrations = [...others, entry]
    await user.save()
    return User.findById(userId).select('-password')
}

/**
 * Removes an app from the user's card.
 * @param userId - Signed-in user id.
 * @param provider - Hub app.
 * @returns The updated user without the password.
 * @throws {import('http-errors').HttpError} 404 for unknown apps or users.
 */
async function removeIntegration(userId, provider) {
    if (provider === 'pinterest' || !READERS[provider]) {
        throw createError.NotFound('That app is not in the hub.')
    }
    const user = await User.findByIdAndUpdate(
        userId,
        { $pull: { integrations: { provider } } },
        { new: true }
    ).select('-password')
    if (!user) throw createError.NotFound('User not found')
    return user
}

module.exports = {
    HUB_ORDER,
    MAX_CARD_INTEGRATIONS,
    assertCardHasRoom,
    cardIntegrationCount,
    connectIntegration,
    hubProviders,
    removeIntegration,
}
