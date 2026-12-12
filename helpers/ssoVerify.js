const crypto = require('crypto')
const jwt = require('jsonwebtoken')
const createError = require('http-errors')

const PROVIDERS = {
    apple: {
        jwksUrl: 'https://appleid.apple.com/auth/keys',
        issuers: ['https://appleid.apple.com'],
        audienceEnv: 'APPLE_CLIENT_IDS',
    },
    google: {
        jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
        issuers: ['https://accounts.google.com', 'accounts.google.com'],
        audienceEnv: 'GOOGLE_CLIENT_IDS',
    },
}

const JWKS_TTL_MS = 60 * 60 * 1000
const jwksCache = new Map()

function audiencesFor(provider) {
    return String(process.env[PROVIDERS[provider].audienceEnv] || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
}

function isProviderConfigured(provider) {
    return Boolean(PROVIDERS[provider]) && audiencesFor(provider).length > 0
}

function publicSsoConfig() {
    const appleIds = audiencesFor('apple')
    const googleIds = audiencesFor('google')
    return {
        apple: appleIds.length ? { clientId: appleIds[0] } : null,
        google: googleIds.length ? { clientId: googleIds[0] } : null,
    }
}

async function fetchJwks(provider, { force = false } = {}) {
    const cached = jwksCache.get(provider)
    if (!force && cached && cached.expiresAt > Date.now()) return cached.keys
    const response = await fetch(PROVIDERS[provider].jwksUrl)
    if (!response.ok) throw createError.ServiceUnavailable('Could not reach sign-in provider')
    const { keys } = await response.json()
    jwksCache.set(provider, { keys, expiresAt: Date.now() + JWKS_TTL_MS })
    return keys
}

async function publicKeyFor(provider, kid) {
    let key = (await fetchJwks(provider)).find((entry) => entry.kid === kid)
    if (!key) key = (await fetchJwks(provider, { force: true })).find((entry) => entry.kid === kid)
    if (!key) throw createError.Unauthorized('Sign-in token not valid')
    return crypto.createPublicKey({ key, format: 'jwk' })
}

function nonceMatches(tokenNonce, nonce) {
    if (!tokenNonce || !nonce) return false
    const hashed = crypto.createHash('sha256').update(nonce).digest('hex')
    return tokenNonce === nonce || tokenNonce === hashed
}

/**
 * Verify an Apple or Google ID token and return the account it proves.
 * Apple's native SDK puts sha256(nonce) in the token; the JS SDKs put the raw nonce.
 */
async function verifySsoIdToken(provider, idToken, nonce) {
    if (!isProviderConfigured(provider)) {
        throw createError.ServiceUnavailable('This sign-in option is not set up yet')
    }
    const decoded = jwt.decode(idToken, { complete: true })
    if (!decoded?.header?.kid) throw createError.Unauthorized('Sign-in token not valid')

    const key = await publicKeyFor(provider, decoded.header.kid)
    let claims
    try {
        claims = jwt.verify(idToken, key, {
            algorithms: ['RS256'],
            audience: audiencesFor(provider),
            issuer: PROVIDERS[provider].issuers,
        })
    } catch (err) {
        throw createError.Unauthorized('Sign-in token not valid')
    }
    if (!nonceMatches(claims.nonce, nonce)) throw createError.Unauthorized('Sign-in token not valid')

    return {
        sub: String(claims.sub),
        email: claims.email ? String(claims.email).toLowerCase() : null,
        emailVerified: claims.email_verified === true || claims.email_verified === 'true',
        name: typeof claims.name === 'string' ? claims.name : '',
    }
}

module.exports = {
    isProviderConfigured,
    publicSsoConfig,
    verifySsoIdToken,
    SSO_PROVIDERS: Object.keys(PROVIDERS),
}
