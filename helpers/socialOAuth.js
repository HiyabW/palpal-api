const crypto = require('crypto')
const createError = require('http-errors')
const User = require('../models/userModels')
const { invalidateFeedCache } = require('./redis')

const PROVIDERS = Object.freeze(['instagram', 'twitter'])
const STATE_TTL_MS = 10 * 60 * 1000
const DEFAULT_API_BASE = 'https://padpal-api.vercel.app'
const DEFAULT_RETURN_URL =
    'https://padpal-web.vercel.app/viewProfile?settings=1&panel=socials'

let socialFetch = (...args) => fetch(...args)

function setSocialFetch(next) {
    socialFetch = next || ((...args) => fetch(...args))
}

function assertProvider(provider) {
    const key = String(provider || '').trim().toLowerCase()
    if (!PROVIDERS.includes(key)) {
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
    const exp = Date.now() + STATE_TTL_MS
    if (provider === 'twitter') {
        const clientId = requireEnv('TWITTER_CLIENT_ID')
        const { verifier, challenge } = pkcePair()
        const state = signState({
            userId: String(userId),
            provider,
            codeVerifier: verifier,
            exp,
        })
        const url = new URL('https://twitter.com/i/oauth2/authorize')
        url.searchParams.set('response_type', 'code')
        url.searchParams.set('client_id', clientId)
        url.searchParams.set('redirect_uri', callbackUrl(provider))
        url.searchParams.set('scope', 'users.read tweet.read offline.access')
        url.searchParams.set('state', state)
        url.searchParams.set('code_challenge', challenge)
        url.searchParams.set('code_challenge_method', 'S256')
        return { url: url.toString() }
    }

    const clientId = requireEnv('INSTAGRAM_APP_ID')
    const state = signState({
        userId: String(userId),
        provider,
        exp,
    })
    const url = new URL('https://www.instagram.com/oauth/authorize')
    url.searchParams.set('client_id', clientId)
    url.searchParams.set('redirect_uri', callbackUrl(provider))
    url.searchParams.set('response_type', 'code')
    url.searchParams.set(
        'scope',
        'instagram_business_basic'
    )
    url.searchParams.set('state', state)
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
    }
}

async function exchangeInstagramCode({ code }) {
    const clientId = requireEnv('INSTAGRAM_APP_ID')
    const clientSecret = requireEnv('INSTAGRAM_APP_SECRET')
    const response = await socialFetch('https://api.instagram.com/oauth/access_token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            grant_type: 'authorization_code',
            redirect_uri: callbackUrl('instagram'),
            code,
        }),
    })
    const body = await readJson(response)
    const shortToken = body.access_token
    const userId = body.user_id || body?.data?.[0]?.user_id
    if (!response.ok || !shortToken || !userId) {
        const error = new Error(
            body?.error_message || body?.error?.message || 'Instagram token exchange failed'
        )
        error.status = 502
        throw error
    }

    const me = await socialFetch(
        `https://graph.instagram.com/v21.0/me?fields=user_id,username&access_token=${encodeURIComponent(shortToken)}`
    )
    const profile = await readJson(me)
    const providerUserId = String(profile.user_id || profile.id || userId)
    const username = profile.username
    if (!me.ok || !providerUserId || !username) {
        const error = new Error(profile?.error?.message || 'Could not load Instagram profile')
        error.status = 502
        throw error
    }
    return {
        providerUserId,
        handle: String(username).replace(/^@/, ''),
        profileUrl: `https://instagram.com/${String(username).replace(/^@/, '')}`,
    }
}

function publicConnection(connection) {
    if (!connection?.providerUserId || !connection?.handle) return null
    return {
        handle: connection.handle,
        profileUrl: connection.profileUrl || '',
        verifiedAt: connection.verifiedAt
            ? new Date(connection.verifiedAt).toISOString()
            : null,
    }
}

function publicSocialConnections(user) {
    const connections = user?.socialConnections || {}
    return {
        instagram: publicConnection(connections.instagram),
        twitter: publicConnection(connections.twitter),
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
        [`${path}.providerUserId`]: profile.providerUserId,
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
    }

    await User.updateOne(
        { _id: userId },
        {
            $set: {
                [path]: connection,
                [provider]: profile.profileUrl,
                lastActiveAt: verifiedAt,
            },
        }
    )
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
    user.lastActiveAt = new Date()
    await user.save()
    await invalidateFeedCache(String(userId))
    return user
}

async function completeOAuthCallback({ provider, code, state, error, errorDescription }) {
    const key = assertProvider(provider)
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
        const profile =
            key === 'twitter'
                ? await exchangeTwitterCode({
                      code,
                      codeVerifier: payload.codeVerifier,
                  })
                : await exchangeInstagramCode({ code })
        await linkConnection(payload.userId, key, profile)
        return redirectWithStatus(key, 'connected')
    } catch (err) {
        const message = err.message || 'Could not connect account'
        const status = err.status === 409 ? 'conflict' : 'error'
        return redirectWithStatus(key, status, message)
    }
}

module.exports = {
    PROVIDERS,
    assertProvider,
    buildAuthorizeUrl,
    callbackUrl,
    completeOAuthCallback,
    disconnectProvider,
    frontendReturnUrl,
    linkConnection,
    publicSocialConnections,
    setSocialFetch,
    signState,
    verifyState,
}
