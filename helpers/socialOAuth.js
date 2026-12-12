/**
 * @fileoverview Social account linking: X OAuth 2.0 with PKCE and signed state, Instagram
 * bio-code verification, handle-only linking for Instagram/X/TikTok, disconnects, and the public
 * connection shape shown on profiles.
 */

const crypto = require('crypto')
const createError = require('http-errors')
const User = require('../models/userModels')
const { invalidateFeedCache } = require('./redis')
const {
    fetchInstagramPublicProfile,
    normalizeInstagramHandle,
} = require('./instagramPublicProfile')
const { assertSocialProfileExists } = require('./socialHandleLookup')

/**
 * Providers that support OAuth linking.
 */
const OAUTH_PROVIDERS = Object.freeze(['twitter'])
/**
 * Providers a user can link by handle or disconnect.
 */
const DISCONNECT_PROVIDERS = Object.freeze(['instagram', 'twitter', 'tiktok'])
const STATE_TTL_MS = 10 * 60 * 1000
const BIO_TTL_MS = 30 * 60 * 1000
const DEFAULT_API_BASE = 'https://padpal-api.vercel.app'
const DEFAULT_RETURN_URL =
    'https://padpal-web.vercel.app/viewProfile?settings=1&panel=socials'

/**
 * Calls the global fetch.
 * @param args - Fetch arguments.
 * @returns The fetch promise.
 */
function defaultFetch(...args) {
    return fetch(...args)
}

/**
 * Fetch used for OAuth calls; replaceable in tests.
 */
let socialFetch = defaultFetch

/**
 * Replaces the fetch used for OAuth calls (tests only).
 * @param next - Fetch replacement, or nothing to restore the global fetch.
 */
function setSocialFetch(next) {
    socialFetch = next || defaultFetch
}

/**
 * Validates an OAuth provider name.
 * @param provider - Provider name.
 * @returns The lowercase provider.
 * @throws {import('http-errors').HttpError} 400 for Instagram (no consumer OAuth) or unknown providers.
 */
function assertOAuthProvider(provider) {
    const key = String(provider || '').trim().toLowerCase()
    if (key === 'instagram') {
        throw createError.BadRequest(
            'Instagram no longer supports consumer OAuth. Use bio-code verification instead.'
        )
    }
    if (!OAUTH_PROVIDERS.includes(key)) {
        throw createError.BadRequest('Unsupported social provider')
    }
    return key
}

/**
 * Validates a linkable provider name.
 * @param provider - Provider name.
 * @returns The lowercase provider.
 * @throws {import('http-errors').HttpError} 400 for unknown providers.
 */
function assertProvider(provider) {
    const key = String(provider || '').trim().toLowerCase()
    if (!DISCONNECT_PROVIDERS.includes(key)) {
        throw createError.BadRequest('Unsupported social provider')
    }
    return key
}

/**
 * Public API origin used in OAuth callback URLs.
 * @returns The origin without a trailing slash.
 */
function apiPublicBase() {
    return String(process.env.SOCIAL_OAUTH_API_BASE || DEFAULT_API_BASE).replace(/\/$/, '')
}

/**
 * Where users land after an OAuth attempt.
 * @returns SOCIAL_OAUTH_RETURN_URL or the production socials settings panel.
 */
function frontendReturnUrl() {
    return (
        process.env.SOCIAL_OAUTH_RETURN_URL ||
        DEFAULT_RETURN_URL
    )
}

/**
 * OAuth callback URL for a provider.
 * @param provider - Provider name.
 * @returns The callback URL.
 */
function callbackUrl(provider) {
    return `${apiPublicBase()}/auth/social/${provider}/callback`
}

/**
 * HMAC secret for OAuth state tokens.
 * @returns SOCIAL_OAUTH_STATE_SECRET, else ACCESS_TOKEN_SECRET.
 * @throws Error with status 503 when neither is set.
 */
function stateSecret() {
    const secret = process.env.SOCIAL_OAUTH_STATE_SECRET || process.env.ACCESS_TOKEN_SECRET
    if (!secret) {
        const error = new Error('Social OAuth state secret is not configured')
        error.status = 503
        throw error
    }
    return secret
}

/**
 * Signs an OAuth state payload as `base64url(json).hmac`.
 * @param payload - State payload (user, provider, PKCE verifier, expiry).
 * @returns The state token.
 */
function signState(payload) {
    const secret = stateSecret()
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
    const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url')
    return `${body}.${sig}`
}

/**
 * Verifies an OAuth state token's signature and expiry.
 * @param token - State token from the callback.
 * @returns The state payload.
 * @throws {import('http-errors').HttpError} 400 for invalid or expired state.
 */
function verifyState(token) {
    const secret = stateSecret()
    const [body, sig] = String(token || '').split('.')
    if (!body || !sig) throw createError.BadRequest('Invalid OAuth state')
    const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url')
    const a = Buffer.from(sig)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw createError.BadRequest('Invalid OAuth state')
    }
    let payload
    try {
        payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    } catch {
        throw createError.BadRequest('Invalid OAuth state')
    }
    if (!payload?.exp || payload.exp < Date.now()) {
        throw createError.BadRequest('OAuth state expired. Try connecting again.')
    }
    return payload
}

/**
 * Creates a PKCE verifier and its S256 challenge.
 * @returns The verifier and challenge.
 */
function pkcePair() {
    const verifier = crypto.randomBytes(32).toString('base64url')
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
    return { verifier, challenge }
}

/**
 * Reads a required environment variable.
 * @param name - Variable name.
 * @returns Its value.
 * @throws Error with status 503 when it is not set.
 */
function requireEnv(name) {
    const value = process.env[name]
    if (!value) {
        const error = new Error(`${name} is not configured`)
        error.status = 503
        throw error
    }
    return value
}

/**
 * Builds the X authorize URL with PKCE and signed state.
 * @param provider - Provider name (X only).
 * @param params - Request context.
 * @param params.userId - Signed-in user id.
 * @returns The authorize URL.
 */
function buildAuthorizeUrl(provider, { userId }) {
    const key = assertOAuthProvider(provider)
    const exp = Date.now() + STATE_TTL_MS
    const clientId = requireEnv('TWITTER_CLIENT_ID')
    const { verifier, challenge } = pkcePair()
    const state = signState({
        userId: String(userId),
        provider: key,
        codeVerifier: verifier,
        exp,
    })
    const url = new URL('https://twitter.com/i/oauth2/authorize')
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('client_id', clientId)
    url.searchParams.set('redirect_uri', callbackUrl(key))
    url.searchParams.set('scope', 'users.read tweet.read offline.access')
    url.searchParams.set('state', state)
    url.searchParams.set('code_challenge', challenge)
    url.searchParams.set('code_challenge_method', 'S256')
    return { url: url.toString() }
}

/**
 * Parses a JSON response body, tolerating invalid JSON.
 * @param response - Fetch response.
 * @returns The body, or an empty object.
 */
async function readJson(response) {
    return response.json().catch(() => ({}))
}

/**
 * Exchanges an X authorization code for a token and loads the user's X profile.
 * @param params - Exchange parameters.
 * @param params.code - Authorization code.
 * @param params.codeVerifier - PKCE verifier from the state.
 * @returns The linked profile (provider user id, handle, profile URL, method).
 * @throws Error with status 502 when X fails.
 */
async function exchangeTwitterCode({ code, codeVerifier }) {
    const clientId = requireEnv('TWITTER_CLIENT_ID')
    const clientSecret = requireEnv('TWITTER_CLIENT_SECRET')
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
    const response = await socialFetch('https://api.twitter.com/2/oauth2/token', {
        method: 'POST',
        headers: {
            Authorization: `Basic ${basic}`,
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
            code,
            grant_type: 'authorization_code',
            redirect_uri: callbackUrl('twitter'),
            code_verifier: codeVerifier,
        }),
    })
    const body = await readJson(response)
    if (!response.ok || !body.access_token) {
        const error = new Error(body?.error_description || body?.error || 'X token exchange failed')
        error.status = 502
        throw error
    }

    const me = await socialFetch('https://api.twitter.com/2/users/me?user.fields=username', {
        headers: { Authorization: `Bearer ${body.access_token}` },
    })
    const profile = await readJson(me)
    const id = profile?.data?.id
    const username = profile?.data?.username
    if (!me.ok || !id || !username) {
        const error = new Error(profile?.detail || 'Could not load X profile')
        error.status = 502
        throw error
    }
    return {
        providerUserId: String(id),
        handle: String(username).replace(/^@/, ''),
        profileUrl: `https://x.com/${String(username).replace(/^@/, '')}`,
        method: 'oauth',
    }
}

/**
 * Sanitizes a feed snapshot to at most six items with id, permalink and thumbnail.
 * @param items - Snapshot items.
 * @returns Public snapshot items.
 */
function publicFeedSnapshot(items) {
    if (!Array.isArray(items) || !items.length) return []
    return items
        .filter((item) => item && item.permalink)
        .slice(0, 6)
        .map((item) => ({
            id: String(item.id || ''),
            permalink: String(item.permalink),
            thumbnailUrl: String(item.thumbnailUrl || ''),
        }))
}

/**
 * Shapes a stored connection for other users.
 * @param connection - Stored connection.
 * @returns The public connection, or null when not linked.
 */
function publicConnection(connection) {
    if (!connection?.providerUserId || !connection?.handle) return null
    return {
        handle: connection.handle,
        profileUrl: connection.profileUrl || '',
        verifiedAt: connection.verifiedAt
            ? new Date(connection.verifiedAt).toISOString()
            : null,
        method: connection.method || null,
        feedSnapshot: publicFeedSnapshot(connection.feedSnapshot),
        snapshotAt: connection.snapshotAt
            ? new Date(connection.snapshotAt).toISOString()
            : null,
    }
}

/**
 * Public view of all of a user's social connections.
 * @param user - User document or plain object.
 * @returns Instagram, X and TikTok connections (null when not linked).
 */
function publicSocialConnections(user) {
    const connections = user?.socialConnections || {}
    return {
        instagram: publicConnection(connections.instagram),
        twitter: publicConnection(connections.twitter),
        tiktok: publicConnection(connections.tiktok),
    }
}

/**
 * Builds the frontend redirect after an OAuth attempt.
 * @param provider - Provider name.
 * @param status - `connected`, `conflict` or `error`.
 * @param detail - Optional message.
 * @returns The redirect URL.
 */
function redirectWithStatus(provider, status, detail) {
    const url = new URL(frontendReturnUrl())
    url.searchParams.set('settings', '1')
    url.searchParams.set('panel', 'socials')
    url.searchParams.set('social', provider)
    url.searchParams.set('status', status)
    if (detail) url.searchParams.set('detail', detail)
    return url.toString()
}

/**
 * Stores a verified connection unless another user already linked the same account.
 * @param userId - User id.
 * @param provider - Provider name.
 * @param profile - Linked profile (id, handle, URL, method, optional feed snapshot).
 * @returns The stored connection.
 * @throws {import('http-errors').HttpError} 409 when another user owns the account.
 */
async function linkConnection(userId, provider, profile) {
    const path = `socialConnections.${provider}`
    const claimed = await User.findOne({
        $or: [
            { [`${path}.providerUserId`]: profile.providerUserId },
            { [`${path}.handle`]: profile.handle },
        ],
        _id: { $ne: userId },
    }).select('_id')
    if (claimed) {
        throw createError.Conflict('That account is already linked to another PadPal user')
    }

    const verifiedAt = new Date()
    const connection = {
        providerUserId: profile.providerUserId,
        handle: profile.handle,
        profileUrl: profile.profileUrl,
        verifiedAt,
        method: profile.method || 'oauth',
    }
    if (Array.isArray(profile.feedSnapshot)) {
        connection.feedSnapshot = publicFeedSnapshot(profile.feedSnapshot)
        connection.snapshotAt = verifiedAt
    }

    const update = {
        $set: {
            [path]: connection,
            [provider]: profile.profileUrl,
            lastActiveAt: verifiedAt,
        },
    }
    if (provider === 'instagram') {
        update.$unset = { instagramBioChallenge: 1 }
    }

    await User.updateOne({ _id: userId }, update)
    await invalidateFeedCache(String(userId))
    return connection
}

/**
 * Removes a user's connection for a provider.
 * @param userId - User id.
 * @param provider - Provider name.
 * @returns The saved user.
 */
async function disconnectProvider(userId, provider) {
    const key = assertProvider(provider)
    const user = await User.findById(userId)
    if (!user) throw createError.NotFound('User not found')

    if (!user.socialConnections) user.socialConnections = {}
    user.socialConnections[key] = undefined
    user.markModified('socialConnections')
    user[key] = ''
    if (key === 'instagram') {
        user.instagramBioChallenge = undefined
        user.markModified('instagramBioChallenge')
    }
    user.lastActiveAt = new Date()
    await user.save()
    await invalidateFeedCache(String(userId))
    return user
}

/**
 * Handles the OAuth callback and returns where to redirect the browser; never throws.
 * @param params - Callback query.
 * @param params.provider - Provider name.
 * @param params.code - Authorization code.
 * @param params.state - Signed state.
 * @param params.error - Provider error code.
 * @param params.errorDescription - Provider error description.
 * @returns The frontend redirect URL with the outcome.
 */
async function completeOAuthCallback({ provider, code, state, error, errorDescription }) {
    const key = assertOAuthProvider(provider)
    if (error) {
        return redirectWithStatus(
            key,
            'error',
            errorDescription || error || 'Authorization was denied'
        )
    }
    if (!code || !state) {
        return redirectWithStatus(key, 'error', 'Missing OAuth code')
    }

    let payload
    try {
        payload = verifyState(state)
    } catch (err) {
        return redirectWithStatus(key, 'error', err.message || 'Invalid OAuth state')
    }
    if (payload.provider !== key || !payload.userId) {
        return redirectWithStatus(key, 'error', 'OAuth state mismatch')
    }

    try {
        const profile = await exchangeTwitterCode({
            code,
            codeVerifier: payload.codeVerifier,
        })
        await linkConnection(payload.userId, key, profile)
        return redirectWithStatus(key, 'connected')
    } catch (err) {
        const message = err.message || 'Could not connect account'
        const status = err.status === 409 ? 'conflict' : 'error'
        return redirectWithStatus(key, status, message)
    }
}

/**
 * Validates and normalizes an X handle.
 * @param raw - Handle as typed.
 * @returns The lowercase handle without `@`.
 * @throws {import('http-errors').HttpError} 400 for invalid handles.
 */
function normalizeTwitterHandle(raw) {
    const handle = String(raw || '')
        .trim()
        .replace(/^@/, '')
        .toLowerCase()
    if (!/^[a-z0-9_]{1,15}$/.test(handle)) {
        throw createError.BadRequest(
            'X handle must be 1-15 letters, numbers, or underscores'
        )
    }
    return handle
}

/**
 * Validates and normalizes a TikTok handle.
 * @param raw - Handle as typed.
 * @returns The lowercase handle without `@`.
 * @throws {import('http-errors').HttpError} 400 for invalid handles.
 */
function normalizeTikTokHandle(raw) {
    const handle = String(raw || '')
        .trim()
        .replace(/^@/, '')
        .toLowerCase()
    if (!/^[a-z0-9._]{2,24}$/.test(handle)) {
        throw createError.BadRequest(
            'TikTok handle must be 2-24 letters, numbers, periods, or underscores'
        )
    }
    return handle
}

/**
 * Validates and normalizes a handle for a provider.
 * @param provider - Provider name.
 * @param raw - Handle as typed.
 * @returns The normalized handle.
 */
function normalizeSocialHandle(provider, raw) {
    const key = assertProvider(provider)
    if (key === 'instagram') return normalizeInstagramHandle(raw)
    if (key === 'tiktok') return normalizeTikTokHandle(raw)
    return normalizeTwitterHandle(raw)
}

/**
 * Public profile URL for a handle.
 * @param provider - Provider name.
 * @param handle - Normalized handle.
 * @returns The profile URL.
 */
function profileUrlForHandle(provider, handle) {
    if (provider === 'instagram') return `https://instagram.com/${handle}`
    if (provider === 'tiktok') return `https://www.tiktok.com/@${handle}`
    return `https://x.com/${handle}`
}

/**
 * Requires an identity-verified user before linking socials.
 * @param userId - User id.
 * @returns The user.
 * @throws {import('http-errors').HttpError} 403 when unverified, 404 when missing.
 */
async function requireIdentityVerified(userId) {
    const user = await User.findById(userId).select('isVerified')
    if (!user) throw createError.NotFound('User not found')
    if (!user.isVerified) {
        throw createError.Forbidden(
            'Verify your identity before linking Instagram, X, or TikTok.'
        )
    }
    return user
}

/**
 * Checks a handle is free on PadPal and exists on the provider.
 * @param userId - Signed-in user id.
 * @param provider - Provider name.
 * @param rawHandle - Handle as typed.
 * @returns Availability, with `reason: 'taken'` when another user has it.
 */
async function isSocialHandleAvailable(userId, provider, rawHandle) {
    await requireIdentityVerified(userId)
    const key = assertProvider(provider)
    const handle = normalizeSocialHandle(key, rawHandle)
    const taken = await User.findOne({
        [`socialConnections.${key}.handle`]: handle,
        _id: { $ne: userId },
    }).select('_id')
    if (taken) {
        return { available: false, reason: 'taken', handle, provider: key }
    }
    await assertSocialProfileExists(key, handle)
    return { available: true, handle, provider: key }
}

/**
 * Links a handle without OAuth after confirming the account exists.
 * @param userId - Signed-in user id.
 * @param provider - Provider name.
 * @param rawHandle - Handle as typed.
 * @returns The updated user.
 */
async function setSocialHandle(userId, provider, rawHandle) {
    await requireIdentityVerified(userId)
    const key = assertProvider(provider)
    const handle = normalizeSocialHandle(key, rawHandle)
    await assertSocialProfileExists(key, handle)
    await linkConnection(userId, key, {
        providerUserId: `handle:${key}:${handle}`,
        handle,
        profileUrl: profileUrlForHandle(key, handle),
        method: 'handle',
    })
    return User.findById(userId)
}

/**
 * Creates a short code the user puts in their Instagram bio.
 * @returns A `pp-xxxxxx` code.
 */
function makeBioCode() {
    return `pp-${crypto.randomBytes(4).toString('hex').slice(0, 6)}`
}

/**
 * Starts a 30-minute Instagram bio-code challenge.
 * @param userId - Signed-in user id.
 * @param rawHandle - Instagram handle.
 * @returns The handle, code and expiry.
 */
async function startInstagramBioChallenge(userId, rawHandle) {
    const handle = normalizeInstagramHandle(rawHandle)
    const code = makeBioCode()
    const expiresAt = new Date(Date.now() + BIO_TTL_MS)
    await User.updateOne(
        { _id: userId },
        {
            $set: {
                instagramBioChallenge: {
                    handle,
                    code,
                    expiresAt,
                },
                lastActiveAt: new Date(),
            },
        }
    )
    return { handle, code, expiresAt: expiresAt.toISOString() }
}

/**
 * Checks the public Instagram bio for the challenge code and links the account with a feed snapshot.
 * @param userId - Signed-in user id.
 * @returns The updated user.
 * @throws {import('http-errors').HttpError} 400 when there is no challenge, it expired, the profile is private or the code is missing.
 */
async function verifyInstagramBioChallenge(userId) {
    const user = await User.findById(userId)
    if (!user) throw createError.NotFound('User not found')
    const challenge = user.instagramBioChallenge
    if (!challenge?.handle || !challenge?.code || !challenge?.expiresAt) {
        throw createError.BadRequest('Start Instagram verification first')
    }
    if (new Date(challenge.expiresAt).getTime() < Date.now()) {
        throw createError.BadRequest('Verification code expired. Start again.')
    }

    const profile = await fetchInstagramPublicProfile(challenge.handle)
    if (profile.isPrivate) {
        throw createError.BadRequest('Instagram profile must be public to verify')
    }
    const bio = String(profile.biography || '')
    if (!bio.toLowerCase().includes(String(challenge.code).toLowerCase())) {
        throw createError.BadRequest(
            'Could not find your PadPal code in the Instagram bio yet. Add it, save, then try again.'
        )
    }

    await linkConnection(userId, 'instagram', {
        providerUserId: String(profile.providerUserId),
        handle: profile.handle,
        profileUrl: `https://instagram.com/${profile.handle}`,
        method: 'bio_code',
        feedSnapshot: profile.media || [],
    })

    return User.findById(userId)
}

/**
 * Refreshes the linked Instagram account's recent-post snapshot.
 * @param userId - Signed-in user id.
 * @returns The updated user.
 * @throws {import('http-errors').HttpError} 400 when Instagram is not linked or the profile is private.
 */
async function refreshInstagramFeedSnapshot(userId) {
    const user = await User.findById(userId)
    if (!user) throw createError.NotFound('User not found')
    const connection = user.socialConnections?.instagram
    if (!connection?.handle || !connection?.providerUserId) {
        throw createError.BadRequest('Connect Instagram before refreshing the feed snapshot')
    }

    const profile = await fetchInstagramPublicProfile(connection.handle)
    if (profile.isPrivate) {
        throw createError.BadRequest('Instagram profile must be public to refresh the snapshot')
    }

    const snapshotAt = new Date()
    connection.feedSnapshot = publicFeedSnapshot(profile.media || [])
    connection.snapshotAt = snapshotAt
    user.markModified('socialConnections')
    user.lastActiveAt = snapshotAt
    await user.save()
    await invalidateFeedCache(String(userId))
    return user
}

module.exports = {
    OAUTH_PROVIDERS,
    PROVIDERS: DISCONNECT_PROVIDERS,
    assertOAuthProvider,
    assertProvider,
    buildAuthorizeUrl,
    callbackUrl,
    completeOAuthCallback,
    disconnectProvider,
    frontendReturnUrl,
    isSocialHandleAvailable,
    linkConnection,
    normalizeSocialHandle,
    normalizeTwitterHandle,
    publicSocialConnections,
    refreshInstagramFeedSnapshot,
    setSocialFetch,
    setSocialHandle,
    signState,
    startInstagramBioChallenge,
    verifyInstagramBioChallenge,
    verifyState,
}
