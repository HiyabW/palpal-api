/**
 * @fileoverview Reads a public Pinterest board (name and up to ten pins) from a board or pin.it
 * short link through Pinterest's public widget API, with strict URL and host validation.
 */

const createError = require('http-errors')

const MAX_PINS = 10
const FETCH_TIMEOUT_MS = 8000
const USER_AGENT = 'Mozilla/5.0 (compatible; PadPal/1.0; +https://padpal-web.vercel.app)'

const UNREADABLE_BOARD = "We couldn't read that board. Make sure it's public, then try again."
const BAD_SHORT_LINK = 'That short link did not lead to a Pinterest board.'
const MAX_SHORT_LINK_HOPS = 3

/**
 * First path segments that are Pinterest pages, not board owners.
 */
const RESERVED_OWNERS = new Set([
    'pin',
    'pins',
    'ideas',
    'today',
    'search',
    'settings',
    'login',
    'signup',
    'business',
    'shopping',
    'topics',
    'news',
    'about',
    'explore',
    'categories',
    'secure',
    'password',
    'oauth',
    'pin-builder',
    '_created',
    'resource',
])

/**
 * Test override for fetch.
 */
let boardFetch = null

/**
 * Replaces fetch for Pinterest calls (tests only).
 * @param next - Fetch replacement, or anything else to restore the global fetch.
 */
function setPinterestBoardFetch(next) {
    boardFetch = typeof next === 'function' ? next : null
}

/**
 * The fetch to use.
 * @returns The test override or the global fetch.
 */
function http() {
    return boardFetch || fetch
}

/**
 * Builds a 400 error.
 * @param message - User-facing message.
 * @returns The HTTP error.
 */
function badRequest(message) {
    return createError.BadRequest(message)
}

/**
 * Pinterest hosts that never serve board pages.
 */
const NON_PAGE_HOSTS = new Set(['api.pinterest.com', 'widgets.pinterest.com'])

/**
 * Classifies a hostname as a pin.it short link or a Pinterest site (any country domain).
 * @param hostname - URL hostname.
 * @returns `short`, `site`, or null for other hosts.
 */
function hostKind(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/\.$/, '')
    if (host === 'pin.it' || host === 'www.pin.it') return 'short'
    if (host === 'pinterest.com' || host.endsWith('.pinterest.com')) return 'site'
    if (/^(?:[a-z0-9-]+\.)?pinterest\.(?:co\.)?[a-z]{2}$/.test(host)) return 'site'
    if (/^(?:[a-z0-9-]+\.)?pinterest\.com\.[a-z]{2}$/.test(host)) return 'site'
    return null
}

/**
 * Whether a hostname serves Pinterest board pages.
 * @param hostname - URL hostname.
 * @returns True for page hosts.
 */
function isPageHost(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/\.$/, '')
    return hostKind(host) === 'site' && !NON_PAGE_HOSTS.has(host)
}

/**
 * Decodes HTML entities, strips tags, collapses whitespace and truncates.
 * @param value - Raw text.
 * @param max - Maximum length.
 * @returns Clean text.
 */
function decodeText(value, max) {
    const decoded = String(value || '')
        .replace(/&#(\d+);/g, (_, n) => {
            const code = Number(n)
            return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
        })
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
            const code = Number.parseInt(hex, 16)
            return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
        })
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    return decoded.slice(0, max)
}

/**
 * Parses user input as a Pinterest URL (adding https:// when missing).
 * @param raw - Pasted link.
 * @returns The URL without its hash.
 * @throws {import('http-errors').HttpError} 400 for invalid or non-Pinterest links.
 */
function asUrl(raw) {
    const trimmed = String(raw ?? '').trim()
    if (!trimmed || trimmed.length > 500) {
        throw badRequest('Paste a Pinterest board link.')
    }
    let url
    try {
        url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
    } catch {
        throw badRequest('Paste a Pinterest board link.')
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw badRequest('Paste a Pinterest board link.')
    }
    if (!hostKind(url.hostname)) {
        throw badRequest('Paste a link from pinterest.com.')
    }
    url.hash = ''
    return url
}

/**
 * Extracts `owner/board` from a board URL path.
 * @param url - Pinterest page URL.
 * @returns The lowercase owner and board slug.
 * @throws {import('http-errors').HttpError} 400 for pins, profiles, sections and reserved paths.
 */
function parseBoardPath(url) {
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[0] === 'pin') {
        throw badRequest('That link is a single pin. Open the board and copy the board link.')
    }
    if (parts.length < 2) {
        throw badRequest('That link is a profile. Open one board and copy its link.')
    }
    if (parts.length > 2) {
        throw badRequest('Paste the board link, not a pin or a section inside the board.')
    }
    const owner = parts[0].toLowerCase()
    const slug = parts[1].toLowerCase()
    if (RESERVED_OWNERS.has(owner) || !/^[a-z0-9_][a-z0-9._]{1,29}$/.test(owner)) {
        throw badRequest("That doesn't look like a Pinterest board link.")
    }
    if (!/^[a-z0-9][a-z0-9_-]{0,99}$/.test(slug)) {
        throw badRequest("That doesn't look like a Pinterest board link.")
    }
    return { owner, slug }
}

/**
 * Resolves a board or short link to its owner and slug, following up to three redirects that
 * stay on Pinterest hosts.
 * @param raw - Pasted link.
 * @returns The owner and board slug.
 * @throws {import('http-errors').HttpError} 400 when the link does not lead to a board.
 */
async function resolveBoard(raw) {
    let current = asUrl(raw)
    if (hostKind(current.hostname) === 'site') {
        return parseBoardPath(current)
    }

    for (let hop = 0; hop < MAX_SHORT_LINK_HOPS; hop += 1) {
        let response
        try {
            response = await http()(current.toString(), {
                method: 'GET',
                redirect: 'manual',
                headers: {
                    'User-Agent': USER_AGENT,
                    Accept: 'text/html',
                },
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            })
        } catch {
            throw badRequest(BAD_SHORT_LINK)
        }
        const location = response.headers?.get?.('location')
        if (!location || response.status < 300 || response.status >= 400) break
        let next
        try {
            next = new URL(location, current)
        } catch {
            throw badRequest(BAD_SHORT_LINK)
        }
        if (
            (next.protocol !== 'https:' && next.protocol !== 'http:') ||
            !hostKind(next.hostname)
        ) {
            throw badRequest(BAD_SHORT_LINK)
        }
        current = next
        if (isPageHost(current.hostname)) {
            return parseBoardPath(current)
        }
    }

    throw badRequest(BAD_SHORT_LINK)
}

/**
 * Allows only HTTPS images from i.pinimg.com.
 * @param url - Image URL.
 * @returns The URL, or an empty string.
 */
function safeImage(url) {
    try {
        const parsed = new URL(String(url || ''))
        if (parsed.protocol !== 'https:' || parsed.hostname !== 'i.pinimg.com') return ''
        return parsed.toString()
    } catch {
        return ''
    }
}

/**
 * Maps widget API pins to safe pin objects, keeping at most {@link MAX_PINS}.
 * @param pins - Raw pins.
 * @returns Pins with id, image URL, link and optional description.
 */
function mapPins(pins) {
    const out = []
    const list = Array.isArray(pins) ? pins : []
    for (const pin of list) {
        if (out.length >= MAX_PINS) break
        const id = String(pin?.id || '')
        if (!/^\d{5,30}$/.test(id)) continue
        const images = pin?.images || {}
        const imageUrl = safeImage(
            images['236x']?.url || images['237x']?.url || images['564x']?.url
        )
        if (!imageUrl) continue
        const description = decodeText(pin.description, 140)
        out.push({
            id,
            imageUrl,
            link: `https://www.pinterest.com/pin/${id}/`,
            ...(description ? { description } : {}),
        })
    }
    return out
}

/**
 * Loads a public board for a profile.
 * @param raw - Pasted board link.
 * @returns The board URL, name, owner, pins and fetch time.
 * @throws {import('http-errors').HttpError} 400 when the board cannot be read.
 */
async function loadPinterestBoard(raw) {
    const { owner, slug } = await resolveBoard(raw)
    const endpoint =
        `https://widgets.pinterest.com/v3/pidgets/boards/` +
        `${encodeURIComponent(owner)}/${encodeURIComponent(slug)}/pins/`

    let response
    try {
        response = await http()(endpoint, {
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'application/json',
            },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        })
    } catch {
        // A 400, not a 5xx: 5xx messages are replaced with a generic one before reaching users.
        throw badRequest('Pinterest did not respond. Try again in a moment.')
    }

    if (!response.ok) {
        const error = badRequest(UNREADABLE_BOARD)
        error.upstreamStatus = response.status
        throw error
    }

    let payload
    try {
        payload = await response.json()
    } catch {
        throw badRequest(UNREADABLE_BOARD)
    }

    if (payload?.status !== 'success' || !payload?.data?.board) {
        throw badRequest(UNREADABLE_BOARD)
    }

    const name = decodeText(payload.data.board.name, 80) || slug.replace(/-/g, ' ')
    return {
        url: `https://www.pinterest.com/${owner}/${slug}/`,
        name,
        owner,
        pins: mapPins(payload.data.pins),
        fetchedAt: new Date(),
    }
}

module.exports = {
    MAX_PINS,
    loadPinterestBoard,
    setPinterestBoardFetch,
}
