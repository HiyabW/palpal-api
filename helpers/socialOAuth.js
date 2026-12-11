const crypto = require('crypto')
const createError = require('http-errors')
const User = require('../models/userModels')
const { invalidateFeedCache } = require('./redis')
const {
    fetchInstagramPublicProfile,
    normalizeInstagramHandle,
} = require('./instagramPublicProfile')
const { assertSocialProfileExists } = require('./socialHandleLookup')

const OAUTH_PROVIDERS = Object.freeze(['twitter'])
const DISCONNECT_PROVIDERS = Object.freeze(['instagram', 'twitter', 'tiktok'])
const STATE_TTL_MS = 10 * 60 * 1000
const BIO_TTL_MS = 30 * 60 * 1000
const DEFAULT_API_BASE = 'https://padpal-api.vercel.app'
const DEFAULT_RETURN_URL =
    'https://padpal-web.vercel.app/viewProfile?settings=1&panel=socials'

let socialFetch = (...args) => fetch(...args)

function setSocialFetch(next) {
    socialFetch = next || ((...args) => fetch(...args))
}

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

function assertProvider(provider) {
    const key = String(provider || '').trim().toLowerCase()
    if (!DISCONNECT_PROVIDERS.includes(key)) {
        throw createError.BadRequest('Unsupported social provider')
    }
    return key
}

function apiPublicBase() {
    return String(process.env.SOCIAL_OAUTH_API_BASE || DEFAULT_API_BASE).replace(/\/$/, '')
}

function frontendReturnUrl() {
    return (
        process.env.SOCIAL_OAUTH_RETURN_URL ||
        DEFAULT_RETURN_URL
    )
}

function callbackUrl(provider) {
    return `${apiPublicBase()}/auth/social/${provider}/callback`
}

function stateSecret() {
    return (
        process.env.SOCIAL_OAUTH_STATE_SECRET ||
        process.env.ACCESS_TOKEN_SECRET ||
        ''
    )
}

function signState(payload) {
    const secret = stateSecret()
    if (!secret) {
        const error = new Error('Social OAuth state secret is not configured')
        error.status = 503
        throw error
    }
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
    const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url')
    return `${body}.${sig}`
}

function verifyState(token) {
    const secret = stateSecret()
    if (!secret) {
        const error = new Error('Social OAuth state secret is not configured')
        error.status = 503
        throw error
    }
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

function pkcePair() {
    const verifier = crypto.randomBytes(32).toString('base64url')
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
    return { verifier, challenge }
}

function requireEnv(name) {
    const value = process.env[name]
    if (!value) {
        const error = new Error(`${name} is not configured`)
        error.status = 503
        throw error
    }
    return value
}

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

async function readJson(response) {
    return response.json().catch(() => ({}))
}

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

function publicSocialConnections(user) {
    const connections = user?.socialConnections || {}
    return {
        instagram: publicConnection(connections.instagram),
        twitter: publicConnection(connections.twitter),
        tiktok: publicConnection(connections.tiktok),
    }
}

function redirectWithStatus(provider, status, detail) {
    const url = new URL(frontendReturnUrl())
    url.searchParams.set('settings', '1')
    url.searchParams.set('panel', 'socials')
    url.searchParams.set('social', provider)
    url.searchParams.set('status', status)
    if (detail) url.searchParams.set('detail', detail)
    return url.toString()
}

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

function normalizeSocialHandle(provider, raw) {
    const key = assertProvider(provider)
    if (key === 'instagram') return normalizeInstagramHandle(raw)
    if (key === 'tiktok') return normalizeTikTokHandle(raw)
    return normalizeTwitterHandle(raw)
}

function profileUrlForHandle(provider, handle) {
    if (provider === 'instagram') return `https://instagram.com/${handle}`
    if (provider === 'tiktok') return `https://www.tiktok.com/@${handle}`
    return `https://x.com/${handle}`
}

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

function makeBioCode() {
    return `pp-${crypto.randomBytes(4).toString('hex').slice(0, 6)}`
}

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

    const refreshed = await User.findById(userId)
    return refreshed
}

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
