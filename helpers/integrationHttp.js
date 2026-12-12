/**
 * @fileoverview Shared HTTP and parsing helpers for the integration hub link readers: a
 * timed fetch that only follows redirects onto allowed hosts, HTML/XML text decoding, and
 * host-allowlisted URL checks.
 */

const createError = require('http-errors')

const FETCH_TIMEOUT_MS = 8000
const MAX_REDIRECTS = 3
const MAX_BODY_CHARS = 2_000_000
const USER_AGENT = 'Mozilla/5.0 (compatible; PadPal/1.0; +https://padpal-web.vercel.app)'

/**
 * Test override for fetch.
 */
let integrationFetch = null

/**
 * Replaces fetch for integration reads (tests only).
 * @param next - Fetch replacement, or anything else to restore the global fetch.
 */
function setIntegrationFetch(next) {
    integrationFetch = typeof next === 'function' ? next : null
}

/**
 * The fetch to use.
 * @returns The test override or the global fetch.
 */
function http() {
    return integrationFetch || fetch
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
 * Whether a hostname matches an allowlist entry (a leading dot allows subdomains).
 * @param hostname - URL hostname.
 * @param hosts - Allowlist.
 * @returns True on a match.
 */
function hostAllowed(hostname, hosts) {
    const host = String(hostname || '').toLowerCase().replace(/\.$/, '')
    return hosts.some((entry) =>
        entry.startsWith('.') ? host.endsWith(entry) && host.length > entry.length : host === entry
    )
}

/**
 * Parses an https URL on an allowed host.
 * @param raw - URL string.
 * @param hosts - Allowlist.
 * @returns The URL string, or an empty string.
 */
function safeUrl(raw, hosts) {
    try {
        const url = new URL(String(raw || '').trim())
        if (url.protocol !== 'https:' || !hostAllowed(url.hostname, hosts)) return ''
        return url.toString()
    } catch {
        return ''
    }
}

/**
 * Parses pasted text as a URL on an allowed host, adding https:// when missing.
 * @param raw - Pasted link.
 * @param hosts - Allowlist.
 * @param message - Error shown for anything else.
 * @returns The URL without its hash.
 * @throws {import('http-errors').HttpError} 400 for invalid or off-host links.
 */
function pastedUrl(raw, hosts, message) {
    const trimmed = String(raw ?? '').trim()
    if (!trimmed || trimmed.length > 500) throw badRequest(message)
    let url
    try {
        url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
    } catch {
        throw badRequest(message)
    }
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !hostAllowed(url.hostname, hosts)) {
        throw badRequest(message)
    }
    url.protocol = 'https:'
    url.hash = ''
    return url
}

/**
 * GETs a page, following up to three redirects that stay on allowed hosts.
 * @param url - Starting URL.
 * @param hosts - Hosts the request may land on.
 * @param accept - Accept header.
 * @returns The final URL and response body text.
 * @throws {import('http-errors').HttpError} 400 when the site can't be reached or answers with an error.
 */
async function fetchText(url, hosts, accept = 'text/html') {
    let current = new URL(url)
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        let response
        try {
            response = await http()(current.toString(), {
                method: 'GET',
                redirect: 'manual',
                headers: { 'User-Agent': USER_AGENT, Accept: accept },
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            })
        } catch {
            // A 400, not a 5xx: 5xx messages are replaced with a generic one before reaching users.
            throw badRequest('That site did not respond. Try again in a moment.')
        }
        const location = response.headers?.get?.('location')
        if (response.status >= 300 && response.status < 400 && location) {
            let next
            try {
                next = new URL(location, current)
            } catch {
                throw badRequest("We couldn't open that link.")
            }
            if (next.protocol !== 'https:' || !hostAllowed(next.hostname, hosts)) {
                throw badRequest("We couldn't open that link.")
            }
            current = next
            continue
        }
        if (!response.ok) {
            const error = badRequest("We couldn't open that link. Make sure it's public.")
            error.upstreamStatus = response.status
            throw error
        }
        const body = String(await response.text()).slice(0, MAX_BODY_CHARS)
        return { url: current, body }
    }
    throw badRequest("We couldn't open that link.")
}

/**
 * Follows a short link's redirects until it lands on a page host, without loading that page.
 * @param url - Short link.
 * @param shortHosts - Hosts that may redirect.
 * @param pageHosts - Hosts the link must end on.
 * @returns The page URL.
 * @throws {import('http-errors').HttpError} 400 when the link leads anywhere else.
 */
async function resolveShortLink(url, shortHosts, pageHosts) {
    let current = new URL(url)
    for (let hop = 0; hop < MAX_REDIRECTS; hop += 1) {
        if (hostAllowed(current.hostname, pageHosts)) return current
        let response
        try {
            response = await http()(current.toString(), {
                method: 'GET',
                redirect: 'manual',
                headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            })
        } catch {
            throw badRequest('That site did not respond. Try again in a moment.')
        }
        const location = response.headers?.get?.('location')
        if (!location || response.status < 300 || response.status >= 400) break
        try {
            current = new URL(location, current)
        } catch {
            break
        }
        if (current.protocol !== 'https:' || !hostAllowed(current.hostname, [...shortHosts, ...pageHosts])) break
    }
    if (hostAllowed(current.hostname, pageHosts) && current.protocol === 'https:') return current
    throw badRequest("That short link didn't lead where we expected.")
}

/**
 * GETs JSON from an allowed host.
 * @param url - URL.
 * @param hosts - Hosts the request may land on.
 * @returns The parsed body.
 * @throws {import('http-errors').HttpError} 400 when the response is not JSON.
 */
async function fetchJson(url, hosts) {
    const { body } = await fetchText(url, hosts, 'application/json')
    try {
        return JSON.parse(body)
    } catch {
        throw badRequest("We couldn't read that link.")
    }
}

/**
 * Decodes HTML entities and CDATA, strips tags, collapses whitespace and truncates.
 * @param value - Raw text.
 * @param max - Maximum length.
 * @returns Clean text.
 */
function decodeText(value, max = 120) {
    const decoded = String(value || '')
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&#(\d+);/g, (_, n) => {
            const code = Number(n)
            return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
        })
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
            const code = Number.parseInt(hex, 16)
            return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
        })
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')
        .trim()
    return decoded.slice(0, max)
}

/**
 * Reads the inner text of the first `<tag>` in an XML or HTML chunk.
 * @param chunk - Markup.
 * @param tag - Tag name (may include a namespace prefix).
 * @returns Raw inner markup, or an empty string.
 */
function tagText(chunk, tag) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const match = String(chunk || '').match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}>`))
    return match ? match[1] : ''
}

/**
 * Reads a `<meta property|name="key" content="...">` value.
 * @param html - Page HTML.
 * @param key - Property or name, such as `og:image`.
 * @returns The decoded content, or an empty string.
 */
function metaContent(html, key) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const tags = String(html || '').match(/<meta\b[^>]*>/gi) || []
    for (const tag of tags) {
        if (!new RegExp(`(?:property|name)=["']${escaped}["']`, 'i').test(tag)) continue
        const content = tag.match(/content=["']([^"']*)["']/i)
        if (content) return decodeText(content[1], 500)
    }
    return ''
}

module.exports = {
    badRequest,
    decodeText,
    fetchJson,
    fetchText,
    hostAllowed,
    metaContent,
    pastedUrl,
    resolveShortLink,
    safeUrl,
    setIntegrationFetch,
    tagText,
}
