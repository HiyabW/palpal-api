const createError = require('http-errors')

const MAX_PINS = 10
const FETCH_TIMEOUT_MS = 8000
const USER_AGENT = 'Mozilla/5.0 (compatible; PadPal/1.0; +https://padpal-web.vercel.app)'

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

let boardFetch = null

function setPinterestBoardFetch(next) {
    boardFetch = typeof next === 'function' ? next : null
}

function http() {
    return boardFetch || fetch
}

function badRequest(message) {
    return createError.BadRequest(message)
}

const NON_PAGE_HOSTS = new Set(['api.pinterest.com', 'widgets.pinterest.com'])

function hostKind(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/\.$/, '')
    if (host === 'pin.it' || host === 'www.pin.it') return 'short'
    if (host === 'pinterest.com' || host.endsWith('.pinterest.com')) return 'site'
    if (/^(?:[a-z0-9-]+\.)?pinterest\.(?:co\.)?[a-z]{2}$/.test(host)) return 'site'
    if (/^(?:[a-z0-9-]+\.)?pinterest\.com\.[a-z]{2}$/.test(host)) return 'site'
    return null
}

function isPageHost(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/\.$/, '')
    return hostKind(host) === 'site' && !NON_PAGE_HOSTS.has(host)
}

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

async function resolveBoard(raw) {
    let current = asUrl(raw)
    if (hostKind(current.hostname) === 'site') {
        return parseBoardPath(current)
    }

    for (let hop = 0; hop < 3; hop += 1) {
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
            throw badRequest('That short link did not lead to a Pinterest board.')
        }
        const location = response.headers?.get?.('location')
        if (!location || response.status < 300 || response.status >= 400) break
        let next
        try {
            next = new URL(location, current)
        } catch {
            throw badRequest('That short link did not lead to a Pinterest board.')
        }
        if (
            (next.protocol !== 'https:' && next.protocol !== 'http:') ||
            !hostKind(next.hostname)
        ) {
            throw badRequest('That short link did not lead to a Pinterest board.')
        }
        current = next
        if (isPageHost(current.hostname)) {
            return parseBoardPath(current)
        }
    }

    throw badRequest('That short link did not lead to a Pinterest board.')
}

function safeImage(url) {
    try {
        const parsed = new URL(String(url || ''))
        if (parsed.protocol !== 'https:' || parsed.hostname !== 'i.pinimg.com') return ''
        return parsed.toString()
    } catch {
        return ''
    }
}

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
        // 5xx bodies are replaced with a generic message, so a failed read stays a 400.
        throw badRequest('Pinterest did not respond. Try again in a moment.')
    }

    if (!response.ok) {
        throw badRequest("We couldn't read that board. Make sure it's public, then try again.")
    }

    let payload
    try {
        payload = await response.json()
    } catch {
        throw badRequest("We couldn't read that board. Make sure it's public, then try again.")
    }

    if (payload?.status !== 'success' || !payload?.data?.board) {
        throw badRequest("We couldn't read that board. Make sure it's public, then try again.")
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
