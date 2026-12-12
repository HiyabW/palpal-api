/**
 * @fileoverview Link readers for the integration hub. Each turns a pasted public link into a
 * card snapshot ({ url, title, subtitle, imageUrl, items }) using only public pages and feeds:
 * Steam profile XML, Spotify's embed page, Apple Music page tags, Letterboxd RSS, a Goodreads
 * profile page, YouTube oEmbed, and a public Strava activity (shown with Strava's embed).
 */

const {
    badRequest,
    decodeText,
    fetchJson,
    fetchText,
    metaContent,
    pastedUrl,
    resolveShortLink,
    safeUrl,
    tagText,
} = require('./integrationHttp')

const MAX_ITEMS = 8
const MAX_TRACKS = 5
const MAX_GAMES = 4

const STEAM_HOSTS = ['steamcommunity.com']
const STEAM_IMAGE_HOSTS = ['.steamstatic.com']
const SPOTIFY_HOSTS = ['open.spotify.com']
const SPOTIFY_SHORT_HOSTS = ['spotify.link', 'open.spotify.com']
const SPOTIFY_IMAGE_HOSTS = ['i.scdn.co', 'mosaic.scdn.co', '.spotifycdn.com']
const APPLE_MUSIC_HOSTS = ['music.apple.com']
const APPLE_IMAGE_HOSTS = ['.mzstatic.com']
const LETTERBOXD_HOSTS = ['letterboxd.com']
const LETTERBOXD_SHORT_HOSTS = ['boxd.it', 'letterboxd.com']
const LETTERBOXD_IMAGE_HOSTS = ['a.ltrbxd.com']
const GOODREADS_HOSTS = ['www.goodreads.com', 'goodreads.com']
const GOODREADS_IMAGE_HOSTS = ['i.gr-assets.com', 'images-na.ssl-images-amazon.com', 'm.media-amazon.com']
const YOUTUBE_HOSTS = ['www.youtube.com', 'youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']
const YOUTUBE_IMAGE_HOSTS = ['i.ytimg.com']
const STRAVA_HOSTS = ['www.strava.com', 'strava.com']
const STRAVA_SHORT_HOSTS = ['strava.app.link']
const STRAVA_EMBED_HOSTS = ['strava-embeds.com']

/**
 * Formats Steam hours on record.
 * @param raw - Hours as text, such as `1,234.5`.
 * @returns A label such as `35 hrs`, or an empty string.
 */
function hoursLabel(raw) {
    const hours = Number(String(raw || '').replace(/,/g, ''))
    if (!Number.isFinite(hours) || hours <= 0) return ''
    const rounded = hours >= 10 ? Math.round(hours) : Math.round(hours * 10) / 10
    return `${rounded.toLocaleString('en-US')} hr${rounded === 1 ? '' : 's'}`
}

/**
 * A typed username rather than a link, like `heyab` or `@heyab`.
 * @param raw - What the user typed.
 * @returns The username without `@`, or null when it looks like a link.
 */
function bareHandle(raw) {
    const text = String(raw ?? '').trim().replace(/^@/, '')
    return /^[A-Za-z0-9_-]{2,32}$/.test(text) ? text : null
}

/**
 * Steam profile URL for a pasted link, a custom URL name, or a 17-digit Steam ID.
 * @param raw - Pasted link or username.
 * @returns The canonical profile URL.
 * @throws {import('http-errors').HttpError} 400 when it isn't a Steam profile link.
 */
function steamProfileUrl(raw) {
    const handle = bareHandle(raw)
    if (handle) {
        return /^\d{17}$/.test(handle)
            ? `https://steamcommunity.com/profiles/${handle}/`
            : `https://steamcommunity.com/id/${handle}/`
    }
    const url = pastedUrl(raw, STEAM_HOSTS, 'Paste your Steam profile link from steamcommunity.com.')
    const match = url.pathname.match(/^\/(id|profiles)\/([^/]+)\/?/)
    if (!match) throw badRequest('Paste your Steam profile link, like steamcommunity.com/id/you.')
    const [, kind, key] = match
    if (kind === 'profiles' && !/^\d{17}$/.test(key)) {
        throw badRequest("That doesn't look like a Steam profile link.")
    }
    if (kind === 'id' && !/^[A-Za-z0-9_-]{2,32}$/.test(key)) {
        throw badRequest("That doesn't look like a Steam profile link.")
    }
    return `https://steamcommunity.com/${kind}/${key}/`
}

/**
 * Reads a public Steam profile's most played games from its profile XML.
 * @param raw - Profile link or username.
 * @returns The card snapshot.
 * @throws {import('http-errors').HttpError} 400 for private or empty profiles.
 */
async function readSteam(raw) {
    const profileUrl = steamProfileUrl(raw)
    const { body } = await fetchText(`${profileUrl}?xml=1`, STEAM_HOSTS, 'application/xml')
    if (/<error>/i.test(body) || !/<profile>/i.test(body)) {
        throw badRequest(
            bareHandle(raw)
                ? `We couldn't find @${bareHandle(raw)} on Steam. Use the name at the end of your Steam profile link (steamcommunity.com/id/…).`
                : "We couldn't find that Steam profile."
        )
    }
    if (decodeText(tagText(body, 'privacyState')) !== 'public') {
        throw badRequest(
            'Your Steam profile is private. Set your profile and Game details to Public, then try again.'
        )
    }
    const steamId = decodeText(tagText(body, 'steamID64'), 20)
    const persona = decodeText(tagText(body, 'steamID'), 60)
    const games = (body.match(/<mostPlayedGame>[\s\S]*?<\/mostPlayedGame>/g) || [])
        .map((chunk) => {
            const appId = (decodeText(tagText(chunk, 'gameLink')).match(/\/app\/(\d+)/) || [])[1]
            return {
                id: appId || '',
                title: decodeText(tagText(chunk, 'gameName'), 80),
                hours: Number(decodeText(tagText(chunk, 'hoursOnRecord')).replace(/,/g, '')) || 0,
                subtitle: hoursLabel(decodeText(tagText(chunk, 'hoursOnRecord'))),
                imageUrl: safeUrl(decodeText(tagText(chunk, 'gameLogo'), 500), STEAM_IMAGE_HOSTS),
            }
        })
        .filter((game) => game.id && game.title)
        .sort((a, b) => b.hours - a.hours)
        .slice(0, MAX_GAMES)
    if (!games.length) {
        throw badRequest(
            "Steam isn't showing any recent games for that profile. Make Game details public, play something, then try again."
        )
    }
    return {
        url: /^\d{17}$/.test(steamId) ? `https://steamcommunity.com/profiles/${steamId}/` : profileUrl,
        title: 'Most played on Steam',
        subtitle: persona,
        items: games.map(({ id, title, subtitle, imageUrl }) => ({
            id,
            title,
            subtitle,
            imageUrl,
            link: `https://store.steampowered.com/app/${id}/`,
        })),
    }
}

const SPOTIFY_TYPES = { playlist: 'Playlist', album: 'Album', artist: 'Artist', track: 'Song' }

/**
 * Spotify entity type and id for a pasted link (short spotify.link links are followed).
 * @param raw - Pasted link.
 * @returns The entity type and id.
 * @throws {import('http-errors').HttpError} 400 for other links.
 */
async function spotifyEntity(raw) {
    let url = pastedUrl(raw, SPOTIFY_SHORT_HOSTS, 'Paste a link from open.spotify.com.')
    if (url.hostname === 'spotify.link') {
        url = await resolveShortLink(url.toString(), ['spotify.link'], SPOTIFY_HOSTS)
    }
    const match = url.pathname.match(/^\/(?:intl-[a-z-]+\/)?(playlist|album|artist|track)\/([A-Za-z0-9]{22})\/?$/)
    if (!match) throw badRequest('Paste a Spotify playlist, album, artist or song link.')
    return { type: match[1], id: match[2] }
}

/**
 * Reads a Spotify playlist, album, artist or song from its public embed page.
 * @param raw - Pasted link.
 * @returns The card snapshot.
 * @throws {import('http-errors').HttpError} 400 when the link can't be read.
 */
async function readSpotify(raw) {
    const { type, id } = await spotifyEntity(raw)
    const url = `https://open.spotify.com/${type}/${id}`
    const { body } = await fetchText(`https://open.spotify.com/embed/${type}/${id}`, SPOTIFY_HOSTS)
    const script = body.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
    let entity = null
    try {
        entity = JSON.parse(script ? script[1] : '').props.pageProps.state.data.entity
    } catch {
        entity = null
    }
    if (!entity) {
        const oembed = await fetchJson(
            `https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`,
            SPOTIFY_HOSTS
        )
        return {
            url,
            title: decodeText(oembed?.title, 80) || 'On repeat',
            subtitle: SPOTIFY_TYPES[type],
            imageUrl: safeUrl(oembed?.thumbnail_url, SPOTIFY_IMAGE_HOSTS),
            items: [],
        }
    }
    const sources = entity.coverArt?.sources || entity.visualIdentity?.image || []
    const cover = (Array.isArray(sources) ? sources : [])
        .map((source) => safeUrl(source?.url, SPOTIFY_IMAGE_HOSTS))
        .find(Boolean)
    const tracks = (Array.isArray(entity.trackList) ? entity.trackList : [])
        .map((track) => {
            const trackId = String(track?.uri || '').match(/^spotify:track:([A-Za-z0-9]{22})$/)
            return {
                id: trackId ? trackId[1] : '',
                title: decodeText(track?.title, 100),
                subtitle: decodeText(track?.subtitle, 100),
            }
        })
        .filter((track) => track.id && track.title)
        .slice(0, MAX_TRACKS)
    const owner = decodeText(entity.subtitle, 60)
    const label = SPOTIFY_TYPES[type]
    return {
        url,
        title: decodeText(entity.name || entity.title, 80) || 'On repeat',
        subtitle: owner && type !== 'artist' && owner !== 'Spotify' ? `${label} · ${owner}` : label,
        imageUrl: cover || '',
        items: tracks.map((track) => ({
            ...track,
            link: `https://open.spotify.com/track/${track.id}`,
        })),
    }
}

const APPLE_TYPES = { playlist: 'Playlist', album: 'Album', artist: 'Artist', song: 'Song' }

/**
 * Reads tracks from Apple Music's JSON-LD, when the page includes it.
 * @param html - Page HTML.
 * @returns Up to five tracks.
 */
function appleTracks(html) {
    const blocks = html.match(/<script[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi) || []
    for (const block of blocks) {
        let data
        try {
            data = JSON.parse(block.replace(/^<script[^>]*>|<\/script>$/gi, ''))
        } catch {
            continue
        }
        const list = data?.track || data?.tracks || data?.audio?.track
        if (!Array.isArray(list)) continue
        return list
            .map((track, index) => ({
                id: String(index),
                title: decodeText(track?.name, 100),
                subtitle: decodeText(track?.byArtist?.name || track?.byArtist?.[0]?.name, 100),
                link: safeUrl(track?.url, APPLE_MUSIC_HOSTS),
            }))
            .filter((track) => track.title)
            .slice(0, MAX_TRACKS)
    }
    return []
}

/**
 * Reads a public Apple Music playlist, album, artist or song page.
 * @param raw - Pasted link.
 * @returns The card snapshot.
 * @throws {import('http-errors').HttpError} 400 when the link can't be read.
 */
async function readAppleMusic(raw) {
    const url = pastedUrl(raw, APPLE_MUSIC_HOSTS, 'Paste a link from music.apple.com.')
    const match = url.pathname.match(/^\/([a-z]{2})\/(playlist|album|artist|song)\/[^/]+\/([A-Za-z0-9.-]+)\/?$/)
    if (!match) throw badRequest('Paste an Apple Music playlist, album, artist or song link.')
    const canonical = `https://music.apple.com${url.pathname}`
    const { body } = await fetchText(canonical, APPLE_MUSIC_HOSTS)
    const title = metaContent(body, 'og:title').replace(/ (?:on|by) Apple Music$/i, '')
    if (!title) throw badRequest("We couldn't read that Apple Music link. Make sure it's public.")
    return {
        url: canonical,
        title: title.slice(0, 80),
        subtitle: APPLE_TYPES[match[2]],
        imageUrl: safeUrl(metaContent(body, 'og:image'), APPLE_IMAGE_HOSTS),
        items: appleTracks(body),
    }
}

/**
 * Letterboxd username for a typed username or a pasted link (boxd.it short links are followed).
 * @param raw - Username or pasted link.
 * @returns The lowercase username.
 * @throws {import('http-errors').HttpError} 400 for other links.
 */
async function letterboxdUser(raw) {
    const handle = bareHandle(raw)
    if (handle && /^[A-Za-z0-9_]{2,15}$/.test(handle)) return handle.toLowerCase()
    let url = pastedUrl(raw, LETTERBOXD_SHORT_HOSTS, 'Paste your Letterboxd profile link.')
    if (url.hostname === 'boxd.it') {
        url = await resolveShortLink(url.toString(), ['boxd.it'], LETTERBOXD_HOSTS)
    }
    const name = (url.pathname.match(/^\/([A-Za-z0-9_]{2,15})(?:\/|$)/) || [])[1]
    if (!name || ['film', 'films', 'list', 'lists', 'members', 'search', 'settings'].includes(name.toLowerCase())) {
        throw badRequest('Paste your Letterboxd profile link, like letterboxd.com/you.')
    }
    return name.toLowerCase()
}

/**
 * Star label for a Letterboxd rating.
 * @param raw - Rating such as `3.5`.
 * @returns Stars such as `★★★½`, or an empty string.
 */
function stars(raw) {
    const rating = Number(raw)
    if (!Number.isFinite(rating) || rating <= 0) return ''
    return '★'.repeat(Math.floor(rating)) + (rating % 1 ? '½' : '')
}

/**
 * Reads a Letterboxd member's latest films from their RSS feed.
 * @param raw - Profile link or username.
 * @returns The card snapshot.
 * @throws {import('http-errors').HttpError} 400 when the profile has no public films.
 */
async function readLetterboxd(raw) {
    const user = await letterboxdUser(raw)
    let body
    try {
        const response = await fetchText(`https://letterboxd.com/${user}/rss/`, LETTERBOXD_HOSTS, 'application/rss+xml')
        body = response.body
    } catch (error) {
        if (error.upstreamStatus === 404) throw badRequest(`We couldn't find @${user} on Letterboxd.`)
        throw error
    }
    const seen = new Set()
    const items = []
    for (const chunk of body.match(/<item>[\s\S]*?<\/item>/g) || []) {
        if (items.length >= MAX_ITEMS) break
        const title = decodeText(tagText(chunk, 'letterboxd:filmTitle'), 100)
        if (!title) continue
        const year = decodeText(tagText(chunk, 'letterboxd:filmYear'), 4)
        const key = `${title}|${year}`
        if (seen.has(key)) continue
        seen.add(key)
        const poster = (tagText(chunk, 'description').match(/<img src="([^"]+)"/) || [])[1]
        items.push({
            id: decodeText(tagText(chunk, 'tmdb:movieId'), 20) || key,
            title,
            subtitle: stars(decodeText(tagText(chunk, 'letterboxd:memberRating'))) || year,
            imageUrl: safeUrl(decodeText(poster, 500), LETTERBOXD_IMAGE_HOSTS),
            link: safeUrl(decodeText(tagText(chunk, 'link'), 500), LETTERBOXD_HOSTS),
        })
    }
    if (!items.length) {
        throw badRequest("We couldn't find any films on that Letterboxd profile yet.")
    }
    return {
        url: `https://letterboxd.com/${user}/`,
        title: 'Recently watched',
        subtitle: user,
        items,
    }
}

/**
 * Goodreads user id for a pasted profile link.
 * @param raw - Pasted link.
 * @returns The numeric user id.
 * @throws {import('http-errors').HttpError} 400 for other links.
 */
function goodreadsUserId(raw) {
    const url = pastedUrl(raw, GOODREADS_HOSTS, 'Paste your Goodreads profile link.')
    const id = (url.pathname.match(/^\/user\/show\/(\d{1,12})(?:-[^/]*)?\/?$/) || [])[1]
    if (!id) throw badRequest('Paste your Goodreads profile link, like goodreads.com/user/show/123.')
    return id
}

/**
 * Full-size Goodreads cover from a thumbnail URL.
 * @param src - Thumbnail URL such as `…/1202._SX50_.jpg`.
 * @returns The larger cover URL, or an empty string.
 */
function goodreadsCover(src) {
    return safeUrl(String(src || '').replace(/\._S[XY]\d+_(?=\.\w+$)/, ''), GOODREADS_IMAGE_HOSTS)
}

/**
 * Reads favorite books (or, failing that, any books) from a public Goodreads profile page.
 * @param raw - Pasted profile link.
 * @returns The card snapshot.
 * @throws {import('http-errors').HttpError} 400 for private profiles or profiles with no books.
 */
async function readGoodreads(raw) {
    const id = goodreadsUserId(raw)
    const profileUrl = `https://www.goodreads.com/user/show/${id}`
    const { body } = await fetchText(profileUrl, GOODREADS_HOSTS)
    const favoritesAt = body.indexOf('featured_shelf')
    const scope = favoritesAt >= 0 ? body.slice(favoritesAt) : body
    const pattern = /<a[^>]*href="(?:https:\/\/www\.goodreads\.com)?\/book\/show\/(\d+)[^"]*"[^>]*>\s*<img([^>]*)>/g
    const seen = new Set()
    const items = []
    let match
    while ((match = pattern.exec(scope)) && items.length < MAX_ITEMS) {
        const [, bookId, attrs] = match
        if (seen.has(bookId)) continue
        const alt = decodeText((attrs.match(/alt="([^"]*)"/) || [])[1], 200)
        const imageUrl = goodreadsCover(decodeText((attrs.match(/src="([^"]*)"/) || [])[1], 500))
        if (!alt || !imageUrl) continue
        seen.add(bookId)
        const split = alt.lastIndexOf(' by ')
        items.push({
            id: bookId,
            title: (split > 0 ? alt.slice(0, split) : alt).slice(0, 100),
            subtitle: split > 0 ? alt.slice(split + 4).slice(0, 80) : '',
            imageUrl,
            link: `https://www.goodreads.com/book/show/${bookId}`,
        })
    }
    if (!items.length) {
        throw badRequest(
            "We couldn't see any books on that Goodreads profile. Make your profile public, then try again."
        )
    }
    return {
        url: profileUrl,
        title: favoritesAt >= 0 ? 'Favorite books' : 'On my shelf',
        subtitle: metaContent(body, 'og:title').slice(0, 60),
        items,
    }
}

/**
 * Canonical YouTube URL for a pasted video or playlist link.
 * @param raw - Pasted link.
 * @returns The watch or playlist URL.
 * @throws {import('http-errors').HttpError} 400 for channels and other pages.
 */
function youtubeUrl(raw) {
    const url = pastedUrl(raw, YOUTUBE_HOSTS, 'Paste a link from youtube.com.')
    const list = url.searchParams.get('list')
    let videoId = url.searchParams.get('v')
    if (url.hostname === 'youtu.be') videoId = url.pathname.slice(1).split('/')[0]
    const shorts = url.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/)
    if (shorts) videoId = shorts[1]
    if (videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId)) {
        return `https://www.youtube.com/watch?v=${videoId}`
    }
    if (list && /^[A-Za-z0-9_-]{10,64}$/.test(list)) {
        return `https://www.youtube.com/playlist?list=${list}`
    }
    throw badRequest('Paste a YouTube video or playlist link.')
}

/**
 * Reads a YouTube video or playlist through oEmbed.
 * @param raw - Pasted link.
 * @returns The card snapshot.
 * @throws {import('http-errors').HttpError} 400 for private or removed videos.
 */
async function readYouTube(raw) {
    const url = youtubeUrl(raw)
    let data
    try {
        data = await fetchJson(
            `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`,
            ['www.youtube.com']
        )
    } catch {
        throw badRequest("We couldn't load that video. Make sure it's public.")
    }
    const title = decodeText(data?.title, 120)
    return {
        url,
        title: 'On YouTube',
        items: [
            {
                id: url,
                title,
                subtitle: decodeText(data?.author_name, 80),
                imageUrl: safeUrl(data?.thumbnail_url, YOUTUBE_IMAGE_HOSTS),
                link: url,
            },
        ],
    }
}

/** Upstream answers that mean the page is gone, not just slow. */
const GONE_STATUSES = [404, 410]

const STRAVA_WIDGETS = ['activity-summary', 'latest-rides', 'latest-runs']
const STRAVA_ACTIVITY_PATH = /^\/activit(?:y|ies)\/(\d{1,15})(?:[/?#]|$)/
const STRAVA_PASTE_HINT = 'Paste the link from Share > Copy link on one of your Strava activities.'

/**
 * Finds the activity id behind a Strava share link (`strava.app.link`). The link redirects to the
 * activity page, or serves a small page that names it, depending on the client.
 * @param url - Share link.
 * @returns The activity id.
 * @throws {import('http-errors').HttpError} 400 when the link doesn't lead to an activity.
 */
async function stravaShareLinkActivity(url) {
    try {
        const page = await resolveShortLink(url.toString(), STRAVA_SHORT_HOSTS, STRAVA_HOSTS)
        const id = (page.pathname.match(STRAVA_ACTIVITY_PATH) || [])[1]
        if (id) return id
    } catch (error) {
        if (!/didn't lead/.test(error.message)) throw error
    }
    const { body } = await fetchText(url.toString(), [...STRAVA_SHORT_HOSTS, ...STRAVA_HOSTS])
    const id = (body.match(/strava\.com\/activities\/(\d{1,15})/) || [])[1]
    if (!id) throw badRequest(`That link isn't a Strava activity. ${STRAVA_PASTE_HINT}`)
    return id
}

/**
 * Reads one public Strava activity for the card. Strava's API terms bar showing a member's data
 * to other people, so the card shows Strava's own activity embed (strava-embeds.com), which
 * Strava draws. Also accepts the older athlete widget embed code saved before activities.
 * @param raw - Activity share link (strava.app.link), activity URL, activity embed, or athlete widget code.
 * @returns The card snapshot: activity link, its title, and the embed URL.
 * @throws {import('http-errors').HttpError} 400 for other links, private or deleted activities.
 */
async function readStrava(raw) {
    const text = String(raw ?? '').trim()
    const src = (text.match(/\bsrc\s*=\s*["']([^"']+)["']/i) || [])[1]
    const embedId = (text.match(/data-embed-id\s*=\s*["'](\d{1,15})["']/i) || [])[1]
    if (/\/athletes\/\d/.test(src || text)) return readStravaAthleteWidget(src || text)

    let id = embedId
    if (!id) {
        const url = pastedUrl(src || text, [...STRAVA_HOSTS, ...STRAVA_SHORT_HOSTS, ...STRAVA_EMBED_HOSTS], STRAVA_PASTE_HINT)
        if (STRAVA_SHORT_HOSTS.includes(url.hostname)) id = await stravaShareLinkActivity(url)
        else id = (url.pathname.match(STRAVA_ACTIVITY_PATH) || [])[1]
    }
    if (!id) throw badRequest(STRAVA_PASTE_HINT)

    const activityUrl = `https://www.strava.com/activities/${id}`
    let page
    try {
        page = await fetchText(activityUrl, STRAVA_HOSTS)
    } catch (error) {
        if (GONE_STATUSES.includes(error.upstreamStatus)) {
            throw badRequest("We couldn't find that Strava activity. It may have been deleted.")
        }
        throw error
    }
    // Strava sends logged-out visitors of a private or deleted activity to its sign-up page.
    if (!STRAVA_ACTIVITY_PATH.test(page.url.pathname)) {
        throw badRequest('That activity is private or was deleted. In Strava, set the activity and your profile to Everyone, then try again.')
    }
    const title = decodeText(metaContent(page.body, 'og:title'), 80).replace(/\s*\|\s*Strava\s*$/i, '')
    return {
        url: activityUrl,
        title: title || 'Strava activity',
        embedUrl: `https://strava-embeds.com/activity/${id}`,
        items: [],
    }
}

/**
 * Reads the older athlete widget embed code ("Share your Activities" on strava.com).
 * @param raw - Widget URL or profile link.
 * @returns The card snapshot: profile link and, for a widget, the widget URL.
 * @throws {import('http-errors').HttpError} 400 for other links or a missing profile.
 */
async function readStravaAthleteWidget(raw) {
    const url = pastedUrl(raw, STRAVA_HOSTS, STRAVA_PASTE_HINT)
    const match = url.pathname.match(/^\/athletes\/(\d{1,12})(?:\/([a-z-]+)\/([A-Za-z0-9]{6,64}))?\/?$/)
    if (!match || (match[2] && !STRAVA_WIDGETS.includes(match[2]))) throw badRequest(STRAVA_PASTE_HINT)
    const [, id, widget, token] = match
    const snapshot = { url: `https://www.strava.com/athletes/${id}`, title: 'On Strava', items: [] }
    if (widget) snapshot.embedUrl = `https://www.strava.com/athletes/${id}/${widget}/${token}`
    try {
        await fetchText(snapshot.embedUrl || snapshot.url, STRAVA_HOSTS)
    } catch (error) {
        // Strava hides most of a profile from logged-out visitors, so only a missing page counts.
        if (GONE_STATUSES.includes(error.upstreamStatus)) {
            throw badRequest("We couldn't find that Strava profile or widget. Copy a fresh link or embed code.")
        }
    }
    return snapshot
}

const READERS = {
    steam: readSteam,
    spotify: readSpotify,
    appleMusic: readAppleMusic,
    letterboxd: readLetterboxd,
    goodreads: readGoodreads,
    youtube: readYouTube,
    strava: readStrava,
}

module.exports = {
    GONE_STATUSES,
    READERS,
    readAppleMusic,
    readGoodreads,
    readLetterboxd,
    readSpotify,
    readSteam,
    readStrava,
    readYouTube,
}
