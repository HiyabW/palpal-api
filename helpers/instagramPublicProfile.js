/**
 * @fileoverview Public Instagram profile scraping (bio, privacy and recent posts) through the web
 * profile API, falling back to parsing the profile page HTML.
 */

const createError = require('http-errors')

/**
 * Public app id Instagram's own web client sends; required by the web profile API.
 */
const IG_WEB_APP_ID = '936619743392459'
/**
 * Maximum recent posts kept in a feed snapshot.
 */
const MAX_SNAPSHOT = 6

/**
 * Test override for the whole lookup.
 */
let profileFetch = null

/**
 * Replaces the profile lookup (tests only).
 * @param next - Lookup replacement, or anything else to restore the real one.
 */
function setInstagramProfileFetch(next) {
    profileFetch = typeof next === 'function' ? next : null
}

/**
 * Validates and normalizes an Instagram handle.
 * @param raw - Handle as typed.
 * @returns The lowercase handle without `@`.
 * @throws {import('http-errors').HttpError} 400 for invalid handles.
 */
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

/**
 * Calls the global fetch.
 * @param args - Fetch arguments.
 * @returns The fetch promise.
 */
function defaultFetch(...args) {
    return fetch(...args)
}

/**
 * Headers that mimic Instagram's mobile web client.
 * @returns Request headers.
 */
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

/**
 * Maps timeline edges to snapshot items, keeping at most {@link MAX_SNAPSHOT}.
 * @param edges - Timeline media edges.
 * @returns Snapshot items with id, permalink and thumbnail URL.
 */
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

/**
 * Parses a web profile API payload.
 * @param payload - API response body.
 * @returns The profile, or null when the payload has no user.
 */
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

/**
 * Finds and parses embedded profile JSON in a profile page.
 * @param html - Page HTML.
 * @returns The parsed JSON, or null.
 */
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
            continue
        }
    }
    return null
}

/**
 * Parses a profile page, preferring embedded JSON and falling back to regex extraction.
 * @param html - Page HTML.
 * @param handle - Normalized handle.
 * @returns The profile.
 */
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

/**
 * Looks up a public Instagram profile.
 * @param rawHandle - Handle as typed.
 * @returns The profile: provider user id, handle, biography, privacy flag and recent media.
 * @throws Error with status 404 when missing, 502 when Instagram blocks or fails the lookup.
 */
async function fetchInstagramPublicProfile(rawHandle) {
    const handle = normalizeInstagramHandle(rawHandle)
    if (profileFetch) {
        return profileFetch(handle)
    }

    const apiUrl = `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(handle)}`
    try {
        const apiRes = await defaultFetch(apiUrl, { headers: browserHeaders() })
        if (apiRes.ok) {
            const body = await apiRes.json().catch(() => null)
            const parsed = profileFromWebInfo(body)
            if (parsed) return parsed
        }
    } catch {
        // The HTML page below is the fallback.
    }

    const pageUrl = `https://www.instagram.com/${encodeURIComponent(handle)}/`
    let pageRes
    try {
        pageRes = await defaultFetch(pageUrl, { headers: browserHeaders() })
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
