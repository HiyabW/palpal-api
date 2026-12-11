const createError = require('http-errors')
const {
    fetchInstagramPublicProfile,
    setInstagramProfileFetch,
} = require('./instagramPublicProfile')

let lookupFetch = (...args) => fetch(...args)

function setSocialLookupFetch(next) {
    lookupFetch = typeof next === 'function' ? next : (...args) => fetch(...args)
}

function browserHeaders() {
    return {
        'User-Agent':
            'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        Accept: 'application/json,text/html;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
    }
}

function notFound(provider) {
    const label =
        provider === 'instagram' ? 'Instagram' : provider === 'tiktok' ? 'TikTok' : 'X'
    return createError.NotFound(`Could not find that ${label} account. Check the handle and try again.`)
}

function instagramOEmbedUrl(handle) {
    // Do NOT attach INSTAGRAM_APP_ID|SECRET. App tokens turn public oEmbed into
    // OAuth 400s on Vercel, which we previously misread as "handle not found".
    const profileUrl = `https://www.instagram.com/${encodeURIComponent(handle)}/`
    const params = new URLSearchParams({
        url: profileUrl,
        omitscript: 'true',
    })
    return `https://graph.facebook.com/v19.0/instagram_oembed?${params.toString()}`
}

function isInstagramMissingPayload(body) {
    if (!body || typeof body !== 'object') return false
    const err = body.error || body
    const message = String(err.message || err.error_user_msg || '')
    const subcode = Number(err.error_subcode || 0)
    if (subcode === 2207045) return true
    return /does not exist|could not be embedded|permission to embed/i.test(message)
}

async function assertInstagramExists(handle) {
    let response
    try {
        response = await lookupFetch(instagramOEmbedUrl(handle), {
            headers: browserHeaders(),
        })
    } catch (err) {
        throw createError.BadGateway(
            err.message || 'Could not verify that Instagram account right now.'
        )
    }

    const body = await response.json().catch(() => null)

    if (response.ok) {
        if (body && typeof body === 'object' && !body.error) return
    }

    if (isInstagramMissingPayload(body) || response.status === 404) {
        throw notFound('instagram')
    }

    // Fallback for transient Graph failures (rate limits / outages).
    try {
        await fetchInstagramPublicProfile(handle)
        return
    } catch (err) {
        if (err.status === 404) throw notFound('instagram')
        if (err.status === 400) throw err
        throw createError.BadGateway(
            err.message || 'Could not verify that Instagram account right now.'
        )
    }
}

async function assertTwitterExists(handle) {
    const url = `https://x.com/${encodeURIComponent(handle)}`
    let response
    try {
        response = await lookupFetch(url, {
            method: 'GET',
            redirect: 'follow',
            headers: browserHeaders(),
        })
    } catch (err) {
        throw createError.BadGateway(
            err.message || 'Could not verify that X account right now.'
        )
    }
    if (response.status === 404) {
        throw notFound('twitter')
    }
    if (!response.ok) {
        throw createError.BadGateway('Could not verify that X account right now.')
    }
}

async function assertTikTokExists(handle) {
    const profileUrl = `https://www.tiktok.com/@${encodeURIComponent(handle)}`
    const url = `https://www.tiktok.com/oembed?url=${encodeURIComponent(profileUrl)}`
    let response
    try {
        response = await lookupFetch(url, { headers: browserHeaders() })
    } catch (err) {
        throw createError.BadGateway(
            err.message || 'Could not verify that TikTok account right now.'
        )
    }
    if (response.status === 404 || response.status === 400) {
        throw notFound('tiktok')
    }
    if (!response.ok) {
        throw createError.BadGateway('Could not verify that TikTok account right now.')
    }
    const body = await response.json().catch(() => null)
    if (!body || typeof body !== 'object') {
        throw notFound('tiktok')
    }
}

async function assertSocialProfileExists(provider, handle) {
    if (provider === 'instagram') return assertInstagramExists(handle)
    if (provider === 'tiktok') return assertTikTokExists(handle)
    return assertTwitterExists(handle)
}

module.exports = {
    assertSocialProfileExists,
    isInstagramMissingPayload,
    instagramOEmbedUrl,
    setInstagramProfileFetch,
    setSocialLookupFetch,
}
