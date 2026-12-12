const ACCESS_TOKEN_COOKIE = 'accessToken'
const REFRESH_TOKEN_COOKIE = 'refreshToken'

const ONE_HOUR_MS = 60 * 60 * 1000
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

function baseCookieOptions(maxAge) {
    const isProduction = process.env.NODE_ENV === 'production'
    return {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? 'none' : 'lax',
        maxAge,
    }
}

function setAccessTokenCookie(res, accessToken) {
    res.cookie(ACCESS_TOKEN_COOKIE, accessToken, baseCookieOptions(ONE_HOUR_MS))
}

function setRefreshTokenCookie(res, refreshToken) {
    res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, baseCookieOptions(SEVEN_DAYS_MS))
}

function setAuthCookies(res, { accessToken, refreshToken }) {
    setAccessTokenCookie(res, accessToken)
    setRefreshTokenCookie(res, refreshToken)
}

function clearAuthCookies(res) {
    const isProduction = process.env.NODE_ENV === 'production'
    const clearOptions = {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? 'none' : 'lax',
    }
    res.clearCookie(ACCESS_TOKEN_COOKIE, clearOptions)
    res.clearCookie(REFRESH_TOKEN_COOKIE, clearOptions)
}

// The iOS app runs at capacitor://localhost, where WKWebView drops these cross-site
// cookies, so native clients get the tokens in the body and send them as a bearer header.
function isNativeClient(req) {
    return req.get('X-PadPal-Client') === 'native'
}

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
