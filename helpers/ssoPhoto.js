/**
 * @fileoverview Copies an Apple/Google sign-up's provider profile photo into PadPal storage (KAN-193).
 */

const createError = require('http-errors')
const User = require('../models/userModels')
const { ALLOWED_CONTENT_TYPES, uploadProfileImageBuffer } = require('./storage')

const MAX_PHOTO_BYTES = 5 * 1024 * 1024
const PHOTO_SIZE_PX = 1024
const GOOGLE_PHOTO_HOST = /(^|\.)googleusercontent\.com$/
const GOOGLE_PHOTO_SIZE_SUFFIX = /=s\d+-c$/

/**
 * Whether a provider photo URL is safe to fetch: https on Google's photo CDN only.
 * @param url - Photo URL from the ID token.
 * @returns True when the server may fetch it.
 */
function isAllowedProviderPhotoUrl(url) {
    try {
        const parsed = new URL(url)
        return parsed.protocol === 'https:' && GOOGLE_PHOTO_HOST.test(parsed.hostname)
    } catch {
        return false
    }
}

/**
 * Asks Google's CDN for a larger square photo than the 96px default in the token.
 * @param url - Photo URL from the ID token.
 * @returns The same photo at PHOTO_SIZE_PX.
 */
function largerPhotoUrl(url) {
    return url.replace(GOOGLE_PHOTO_SIZE_SUFFIX, `=s${PHOTO_SIZE_PX}-c`)
}

/**
 * Downloads the user's provider photo into storage once; later calls return the stored copy.
 * @param user - User with `ssoAccounts` selected.
 * @returns The stored image URL, or null when the provider gave no usable photo.
 * @throws 502 when the photo can't be fetched or isn't an image.
 */
async function importProviderPhoto(user) {
    const account = (user.ssoAccounts || []).find((entry) => entry.picture)
    if (!account) return null
    if (account.importedPicture) return account.importedPicture
    const source = account.picture
    if (!isAllowedProviderPhotoUrl(source)) return null

    const response = await fetch(largerPhotoUrl(source), { redirect: 'error' })
    const contentType = String(response.headers.get('content-type') || '').split(';')[0].trim()
    if (!response.ok || !ALLOWED_CONTENT_TYPES.has(contentType)) {
        throw createError.BadGateway('Could not load your sign-in photo')
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length === 0 || buffer.length > MAX_PHOTO_BYTES) {
        throw createError.BadGateway('Could not load your sign-in photo')
    }

    const { imageUrl } = await uploadProfileImageBuffer({
        userId: String(user._id),
        buffer,
        contentType,
    })
    await User.updateOne(
        { _id: user._id, 'ssoAccounts.sub': account.sub, 'ssoAccounts.provider': account.provider },
        { $set: { 'ssoAccounts.$.importedPicture': imageUrl } }
    )
    return imageUrl
}

module.exports = { importProviderPhoto, isAllowedProviderPhotoUrl, largerPhotoUrl }
