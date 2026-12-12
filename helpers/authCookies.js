/**
 * @fileoverview Auth cookie helpers. The iOS app runs at capacitor://localhost, where WKWebView
 * drops these cross-site cookies, so native clients get tokens in the response body instead and
 * send them as a bearer header.
 */

const ACCESS_TOKEN_COOKIE = 'accessToken'
const REFRESH_TOKEN_COOKIE = 'refreshToken'

const ONE_HOUR_MS = 60 * 60 * 1000
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Cookie options for auth cookies: httpOnly, and cross-site `secure`/`SameSite=None` in production.
 * @param maxAge - Cookie lifetime in milliseconds.
 * @returns Express cookie options.
 */
function baseCookieOptions(maxAge) {
    const isProduction = process.env.NODE_ENV === 'production'
    return {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? 'none' : 'lax',
        maxAge,
    }
}

/**
 * Sets the one-hour access token cookie.
 * @param res - Express response.
 * @param accessToken - Signed access token.
 */
function setAccessTokenCookie(res, accessToken) {
    res.cookie(ACCESS_TOKEN_COOKIE, accessToken, baseCookieOptions(ONE_HOUR_MS))
}

/**
 * Sets the seven-day refresh token cookie.
 * @param res - Express response.
 * @param refreshToken - Signed refresh token.
 */
function setRefreshTokenCookie(res, refreshToken) {
    res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, baseCookieOptions(SEVEN_DAYS_MS))
}

/**
 * Sets both auth cookies.
 * @param res - Express response.
 * @param tokens - Tokens to set.
 * @param tokens.accessToken - Signed access token.
 * @param tokens.refreshToken - Signed refresh token.
 */
function setAuthCookies(res, { accessToken, refreshToken }) {
    setAccessTokenCookie(res, accessToken)
    setRefreshTokenCookie(res, refreshToken)
}

/**
 * Clears both auth cookies with the options they were set with.
 * @param res - Express response.
 */
function clearAuthCookies(res) {
    const { maxAge: _maxAge, ...clearOptions } = baseCookieOptions()
    res.clearCookie(ACCESS_TOKEN_COOKIE, clearOptions)
    res.clearCookie(REFRESH_TOKEN_COOKIE, clearOptions)
}

/**
 * Whether the request comes from the native app.
 * @param req - Express request.
 * @returns True when `X-PadPal-Client: native` is sent.
 */
function isNativeClient(req) {
    return req.get('X-PadPal-Client') === 'native'
}

/**
 * Token fields to include in an auth response body for native clients.
 * @param req - Express request.
 * @param tokens - Issued tokens.
 * @param tokens.accessToken - Signed access token.
 * @param tokens.refreshToken - Signed refresh token.
 * @returns The tokens for native clients, otherwise an empty object.
 */
function nativeTokenFields(req, { accessToken, refreshToken }) {
    return isNativeClient(req) ? { accessToken, refreshToken } : {}
}

module.exports = {
    isNativeClient,
    nativeTokenFields,
    ACCESS_TOKEN_COOKIE,
    REFRESH_TOKEN_COOKIE,
    setAccessTokenCookie,
    setRefreshTokenCookie,
    setAuthCookies,
    clearAuthCookies,
}
