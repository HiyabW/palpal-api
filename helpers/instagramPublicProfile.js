const createError = require('http-errors')

const IG_WEB_APP_ID = '936619743392459'
const MAX_SNAPSHOT = 6

let profileFetch = null

function setInstagramProfileFetch(next) {
    profileFetch = typeof next === 'function' ? next : null
}

function normalizeInstagramHandle(raw) {
    const handle = String(raw || '')
        .trim()
        .replace(/^@/, '')
        .toLowerCase()
    if (!/^[a-z0-9._]{1,30}$/.test(handle)) {
        throw createError.BadRequest('Instagram handle must be 1-30 letters, numbers, periods, or underscores')
    }
    return handle
}

function defaultFetch(...args) {
    return fetch(...args)
}

function browserHeaders() {
    return {
        'User-Agent':
            'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        Accept: 'application/json,text/html;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'X-IG-App-ID': IG_WEB_APP_ID,
        Referer: 'https://www.instagram.com/',
    }
}

function mapTimelineMedia(edges) {
    const list = Array.isArray(edges) ? edges : []
    const out = []
    for (const edge of list) {
        const node = edge?.node || edge
        if (!node) continue
        const shortcode = node.shortcode || node.code
        const id = String(node.id || shortcode || '')
        if (!id || !shortcode) continue
        const thumbnailUrl =
            node.display_url ||
            node.thumbnail_src ||
            node.thumbnail_url ||
            node.image_versions2?.candidates?.[0]?.url ||
            ''
        out.push({
            id,
            permalink: `https://www.instagram.com/p/${shortcode}/`,
            thumbnailUrl: String(thumbnailUrl || ''),
        })
        if (out.length >= MAX_SNAPSHOT) break
    }
    return out
}

function profileFromWebInfo(payload) {
    const user = payload?.data?.user || payload?.user
    if (!user) return null
    const handle = String(user.username || '')
        .replace(/^@/, '')
        .toLowerCase()
    if (!handle) return null
    return {
        providerUserId: String(user.id || user.pk || `ig:${handle}`),
        handle,
        biography: String(user.biography || user.bio || ''),
        isPrivate: Boolean(user.is_private ?? user.isPrivate),
        media: mapTimelineMedia(
            user.edge_owner_to_timeline_media?.edges ||
                user.edge_felix_video_timeline?.edges ||
                []
        ),
    }
}

function extractSharedJson(html) {
    const patterns = [
        /<script type="application\/json" id="__NEXT_DATA__">([\s\S]*?)<\/script>/i,
        /window\._sharedData\s*=\s*(\{[\s\S]*?\});/i,
        /"user"\s*:\s*(\{[\s\S]*?"biography"[\s\S]*?\})\s*,\s*"status"/i,
    ]
    for (const pattern of patterns) {
        const match = html.match(pattern)
        if (!match?.[1]) continue
        try {
            return JSON.parse(match[1])
        } catch {
            // keep trying
        }
    }
    return null
}

function profileFromHtml(html, handle) {
    const biographyMatch = html.match(/"biography"\s*:\s*"((?:\\.|[^"\\])*)"/)
    const privateMatch = html.match(/"is_private"\s*:\s*(true|false)/)
    const idMatch = html.match(/"profilePage_(\d+)"/) || html.match(/"id"\s*:\s*"(\d+)"/)
    const biography = biographyMatch
        ? biographyMatch[1]
              .replace(/\\n/g, '\n')
              .replace(/\\"/g, '"')
              .replace(/\\\\/g, '\\')
        : ''

    const media = []
    const shortcodeRe = /"shortcode"\s*:\s*"([A-Za-z0-9_-]+)"/g
    const seen = new Set()
    let m
    while ((m = shortcodeRe.exec(html)) && media.length < MAX_SNAPSHOT) {
        const shortcode = m[1]
        if (seen.has(shortcode)) continue
        seen.add(shortcode)
        media.push({
            id: shortcode,
            permalink: `https://www.instagram.com/p/${shortcode}/`,
            thumbnailUrl: '',
        })
    }

    const nested = extractSharedJson(html)
    const fromNested = nested ? profileFromWebInfo(nested) : null
    if (fromNested) return fromNested

    return {
        providerUserId: String(idMatch?.[1] || `ig:${handle}`),
        handle,
        biography,
        isPrivate: privateMatch ? privateMatch[1] === 'true' : false,
        media,
    }
}

async function fetchInstagramPublicProfile(rawHandle) {
    const handle = normalizeInstagramHandle(rawHandle)
    if (profileFetch) {
        return profileFetch(handle)
    }

    const fetchImpl = defaultFetch
    const apiUrl = `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(handle)}`
    try {
        const apiRes = await fetchImpl(apiUrl, { headers: browserHeaders() })
        if (apiRes.ok) {
            const body = await apiRes.json().catch(() => null)
            const parsed = profileFromWebInfo(body)
            if (parsed) return parsed
        }
    } catch {
        // fall through to HTML
    }

    const pageUrl = `https://www.instagram.com/${encodeURIComponent(handle)}/`
    let pageRes
    try {
        pageRes = await fetchImpl(pageUrl, { headers: browserHeaders() })
    } catch (err) {
        const error = new Error(err.message || 'Could not reach Instagram')
        error.status = 502
        throw error
    }
    if (!pageRes.ok) {
        const error = new Error(
            pageRes.status === 404
                ? 'Instagram profile not found'
                : 'Instagram blocked the profile lookup. Try again in a bit.'
        )
        error.status = pageRes.status === 404 ? 404 : 502
        throw error
    }
    const html = await pageRes.text()
    if (/login/i.test(html) && !/"biography"/i.test(html)) {
        const error = new Error(
            'Instagram blocked the profile lookup. Make sure the account is public, then try again.'
        )
        error.status = 502
        throw error
    }
    return profileFromHtml(html, handle)
}

module.exports = {
    MAX_SNAPSHOT,
    fetchInstagramPublicProfile,
    normalizeInstagramHandle,
    setInstagramProfileFetch,
}
