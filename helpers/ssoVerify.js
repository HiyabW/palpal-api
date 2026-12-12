/**
 * @fileoverview Verifies Apple and Google ID tokens against their published JWKS (KAN-182).
 */
const crypto = require('crypto')
const jwt = require('jsonwebtoken')
const createError = require('http-errors')

const PROVIDERS = {
    apple: {
        jwksUrl: 'https://appleid.apple.com/auth/keys',
        issuers: ['https://appleid.apple.com'],
        audienceEnv: 'APPLE_CLIENT_IDS',
        flagEnv: 'SSO_APPLE_ENABLED',
    },
    google: {
        jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
        issuers: ['https://accounts.google.com', 'accounts.google.com'],
        audienceEnv: 'GOOGLE_CLIENT_IDS',
        flagEnv: 'SSO_GOOGLE_ENABLED',
    },
}

const JWKS_TTL_MS = 60 * 60 * 1000
const jwksCache = new Map()

/**
 * Accepted token audiences for a provider, from its env var.
 * @param provider - `apple` or `google`.
 * @returns Client IDs, first one used by the web client.
 */
function audiencesFor(provider) {
    return String(process.env[PROVIDERS[provider].audienceEnv] || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
}

/**
 * Whether a provider's feature flag is on. Off unless set to 1/true/yes.
 * @param provider - `apple` or `google`.
 * @returns True when the flag is on.
 */
function isProviderEnabled(provider) {
    const raw = String(process.env[PROVIDERS[provider].flagEnv] || '').trim().toLowerCase()
    return raw === '1' || raw === 'true' || raw === 'yes'
}

/**
 * Whether a provider is switched on and has at least one client ID configured.
 * @param provider - `apple` or `google`.
 * @returns True when the provider can be used.
 */
function isProviderConfigured(provider) {
    return Boolean(PROVIDERS[provider]) && isProviderEnabled(provider) && audiencesFor(provider).length > 0
}

/**
 * Client IDs the web app needs, null for providers that are off or not set up.
 * @returns `{ apple, google }`, each `{ clientId }` or null.
 */
function publicSsoConfig() {
    /**
     * Public config for one provider.
     * @param provider - `apple` or `google`.
     * @returns `{ clientId }` or null.
     */
    const clientFor = (provider) =>
        isProviderConfigured(provider) ? { clientId: audiencesFor(provider)[0] } : null
    return { apple: clientFor('apple'), google: clientFor('google') }
}

/**
 * Fetches and caches a provider's signing keys.
 * @param provider - `apple` or `google`.
 * @param options - Fetch options.
 * @param options.force - Skip the cache.
 * @returns The provider's JWKs.
 */
async function fetchJwks(provider, { force = false } = {}) {
    const cached = jwksCache.get(provider)
    if (!force && cached && cached.expiresAt > Date.now()) return cached.keys
    const response = await fetch(PROVIDERS[provider].jwksUrl)
    if (!response.ok) throw createError.ServiceUnavailable('Could not reach sign-in provider')
    const { keys } = await response.json()
    jwksCache.set(provider, { keys, expiresAt: Date.now() + JWKS_TTL_MS })
    return keys
}

/**
 * Finds the signing key for a token, refetching once for rotated keys.
 * @param provider - `apple` or `google`.
 * @param kid - Key id from the token header.
 * @returns The public key.
 */
async function publicKeyFor(provider, kid) {
    let key = (await fetchJwks(provider)).find((entry) => entry.kid === kid)
    if (!key) key = (await fetchJwks(provider, { force: true })).find((entry) => entry.kid === kid)
    if (!key) throw createError.Unauthorized('Sign-in token not valid')
    return crypto.createPublicKey({ key, format: 'jwk' })
}

/**
 * Compares the token nonce with the client's raw nonce or its sha256.
 * @param tokenNonce - Nonce claim from the token.
 * @param nonce - Raw nonce the client generated.
 * @returns True when they match.
 */
function nonceMatches(tokenNonce, nonce) {
    if (!tokenNonce || !nonce) return false
    const hashed = crypto.createHash('sha256').update(nonce).digest('hex')
    return tokenNonce === nonce || tokenNonce === hashed
}

/**
 * Verify an Apple or Google ID token and return the account it proves.
 * Apple's native SDK puts sha256(nonce) in the token; the JS SDKs put the raw nonce.
 * @param provider - `apple` or `google`.
 * @param idToken - ID token from the provider.
 * @param nonce - Raw nonce the client generated.
 * @returns `{ sub, email, emailVerified, name, picture }` from the token.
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
        picture: typeof claims.picture === 'string' ? claims.picture : null,
    }
}

module.exports = {
    isProviderConfigured,
    isProviderEnabled,
    publicSsoConfig,
    verifySsoIdToken,
    SSO_PROVIDERS: Object.keys(PROVIDERS),
}
