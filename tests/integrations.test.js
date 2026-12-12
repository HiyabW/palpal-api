/**
 * @fileoverview Integration hub (KAN-200): link readers for each app, the config endpoint, the
 * apps-per-card limit (Pinterest included), and connecting and removing apps.
 */

const request = require('supertest')
const { app } = require('../app')
const User = require('../models/userModels')
const { setIntegrationFetch } = require('../helpers/integrationHttp')
const { setPinterestBoardFetch } = require('../helpers/pinterestBoard')
const { MAX_CARD_INTEGRATIONS } = require('../helpers/integrations')
const {
    readAppleMusic,
    readGoodreads,
    readLetterboxd,
    readSpotify,
    readSteam,
    readStrava,
    readYouTube,
} = require('../helpers/integrationReaders')
const {
    authHeader,
    clearDb,
    registerAndLogin,
    startTestDb,
    stopTestDb,
} = require('./helpers')

/**
 * Fake fetch response.
 * @param body - Text body (objects are JSON-encoded).
 * @param status - HTTP status.
 * @param location - Redirect target.
 * @returns A fetch-like response.
 */
function respond(body, status = 200, location = null) {
    const text = typeof body === 'string' ? body : JSON.stringify(body)
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (name) => (String(name).toLowerCase() === 'location' ? location : null) },
        text: async () => text,
        json: async () => JSON.parse(text),
    }
}

/**
 * Installs a fetch fake that answers by URL substring and records calls.
 * @param routes - `[substring, response]` pairs, first match wins.
 * @returns The list of requested URLs.
 */
function fakeFetch(routes) {
    const calls = []
    setIntegrationFetch(async (url) => {
        calls.push(String(url))
        const hit = routes.find(([part]) => String(url).includes(part))
        return hit ? hit[1] : respond('not found', 404)
    })
    return calls
}

/**
 * Steam profile XML.
 * @param games - `[name, appId, hours]` tuples.
 * @param privacy - privacyState value.
 * @returns XML text.
 */
function steamXml(games, privacy = 'public') {
    const list = games
        .map(
            ([name, id, hours]) => `<mostPlayedGame>
 <gameName><![CDATA[${name}]]></gameName>
 <gameLink><![CDATA[https://steamcommunity.com/app/${id}]]></gameLink>
 <gameLogo><![CDATA[https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${id}/capsule_184x69.jpg?t=1]]></gameLogo>
 <hoursOnRecord>${hours}</hoursOnRecord>
 </mostPlayedGame>`
        )
        .join('\n')
    return `<?xml version="1.0"?><profile>
 <steamID64>76561197960434622</steamID64>
 <steamID><![CDATA[al]]></steamID>
 <privacyState>${privacy}</privacyState>
 <mostPlayedGames>${list}</mostPlayedGames>
</profile>`
}

const SPOTIFY_EMBED = `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: {
        pageProps: {
            state: {
                data: {
                    entity: {
                        name: 'Today’s Top Hits',
                        subtitle: 'Spotify',
                        coverArt: { sources: [{ url: 'https://i.scdn.co/image/abc' }] },
                        trackList: [
                            { uri: 'spotify:track:0KZi2EIPlUGzm75Mcp9MGo', title: 'VOGUE', subtitle: 'Don Toliver' },
                            { uri: 'spotify:episode:xyz', title: 'Not a track', subtitle: '' },
                            { uri: 'spotify:track:2sFepQNyl1WjpROruP8bJ0', title: 'Housewife', subtitle: 'Tate McRae' },
                        ],
                    },
                },
            },
        },
    },
})}</script></html>`

const LETTERBOXD_RSS = `<rss><channel>
<item><title>Dune: Part Three, 2026 - ★★½</title><link>https://letterboxd.com/dave/film/dune-part-three/</link>
<letterboxd:filmTitle>Dune: Part Three</letterboxd:filmTitle><letterboxd:filmYear>2026</letterboxd:filmYear>
<letterboxd:memberRating>2.5</letterboxd:memberRating><tmdb:movieId>1170608</tmdb:movieId>
<description><![CDATA[ <p><img src="https://a.ltrbxd.com/resized/film-poster/dune.jpg?v=1"/></p> ]]></description></item>
<item><title>A list</title><link>https://letterboxd.com/dave/list/best/</link><description>list</description></item>
<item><title>Rewatch</title><link>https://letterboxd.com/dave/film/dune-part-three/1/</link>
<letterboxd:filmTitle>Dune: Part Three</letterboxd:filmTitle><letterboxd:filmYear>2026</letterboxd:filmYear></item>
<item><title>Holy Boy</title><link>https://letterboxd.com/dave/film/the-holy-boy/</link>
<letterboxd:filmTitle>The Holy Boy</letterboxd:filmTitle><letterboxd:filmYear>2025</letterboxd:filmYear>
<description><![CDATA[<img src="https://evil.example/x.jpg"/>]]></description></item>
</channel></rss>`

const GOODREADS_PAGE = `<html><head><meta property="og:title" content="Brad Dickason"></head><body>
<div id="currentlyReadingReviews"><a href="/book/show/999-other"><img alt="Other by Someone" src="https://i.gr-assets.com/books/999._SX98_.jpg"></a></div>
<div id="featured_shelf">
<a href="/book/show/1202.Freakonomics"><img alt="Freakonomics by Steven D. Levitt" src="https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/1550917827l/1202._SX50_.jpg"></a>
<a href="https://www.goodreads.com/book/show/1202.Freakonomics"><img alt="Freakonomics by Steven D. Levitt" src="https://i.gr-assets.com/x/1202._SX50_.jpg"></a>
<a href="/book/show/22328.Neuromancer"><img src="https://i.gr-assets.com/x/22328._SY75_.jpg" alt="Neuromancer by William Gibson"></a>
<a href="/book/show/1.Bad"><img alt="Bad by Host" src="https://evil.example/1._SX50_.jpg"></a>
</div></body></html>`

describe('integration link readers', () => {
    afterEach(() => setIntegrationFetch(null))

    test('Steam reads most played games from a public profile, most hours first', async () => {
        const calls = fakeFetch([
            ['steamcommunity.com/id/gaben', respond(steamXml([['Control', 870780, '8.7'], ["Baldur's Gate 3", 1086940, '1,234.5']]))],
        ])
        const snapshot = await readSteam('steamcommunity.com/id/gaben/?tab=all')
        expect(calls).toEqual(['https://steamcommunity.com/id/gaben/?xml=1'])
        expect(snapshot.url).toBe('https://steamcommunity.com/profiles/76561197960434622/')
        expect(snapshot.subtitle).toBe('al')
        expect(snapshot.items.map((item) => [item.title, item.subtitle])).toEqual([
            ["Baldur's Gate 3", '1,235 hrs'],
            ['Control', '8.7 hrs'],
        ])
        expect(snapshot.items[0].link).toBe('https://store.steampowered.com/app/1086940/')
        expect(snapshot.items[0].imageUrl).toMatch(/^https:\/\/shared\.fastly\.steamstatic\.com\//)
    })

    test('Steam explains private, empty and unknown profiles', async () => {
        fakeFetch([['/id/private', respond(steamXml([], 'friendsonly'))], ['/id/idle', respond(steamXml([]))], ['/id/missing', respond('<response><error>nope</error></response>')]])
        await expect(readSteam('https://steamcommunity.com/id/private')).rejects.toThrow(/private/)
        await expect(readSteam('https://steamcommunity.com/id/idle')).rejects.toThrow(/recent games/)
        await expect(readSteam('https://steamcommunity.com/id/missing')).rejects.toThrow(/couldn't find/)
        await expect(readSteam('https://steamcommunity.com/app/570')).rejects.toThrow(/profile link/)
        await expect(readSteam('https://steamcommunity.com/profiles/123')).rejects.toThrow(/doesn't look/)
        await expect(readSteam('https://evil.example/id/x')).rejects.toThrow(/steamcommunity/)
    })

    test('Steam refuses redirects off Steam', async () => {
        fakeFetch([['steamcommunity.com', respond('', 302, 'https://evil.example/x')]])
        await expect(readSteam('https://steamcommunity.com/id/gaben')).rejects.toThrow(/couldn't open/)
    })

    test('Spotify reads the embed page and keeps only tracks', async () => {
        const calls = fakeFetch([['/embed/playlist/37i9dQZF1DXcBWIGoYBM5M', respond(SPOTIFY_EMBED)]])
        const snapshot = await readSpotify('https://open.spotify.com/intl-de/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc')
        expect(calls).toEqual(['https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M'])
        expect(snapshot).toMatchObject({
            url: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
            title: 'Today’s Top Hits',
            subtitle: 'Playlist',
            imageUrl: 'https://i.scdn.co/image/abc',
        })
        expect(snapshot.items).toEqual([
            { id: '0KZi2EIPlUGzm75Mcp9MGo', title: 'VOGUE', subtitle: 'Don Toliver', link: 'https://open.spotify.com/track/0KZi2EIPlUGzm75Mcp9MGo' },
            { id: '2sFepQNyl1WjpROruP8bJ0', title: 'Housewife', subtitle: 'Tate McRae', link: 'https://open.spotify.com/track/2sFepQNyl1WjpROruP8bJ0' },
        ])
    })

    test('Spotify follows spotify.link and falls back to oEmbed', async () => {
        fakeFetch([
            ['spotify.link/abc', respond('', 301, 'https://open.spotify.com/album/1A2GTWGtFfWp7KSQTwWOyo')],
            ['/oembed', respond({ title: 'Some Album', thumbnail_url: 'https://i.scdn.co/image/cover' })],
            ['/album/1A2GTWGtFfWp7KSQTwWOyo', respond('<html>no data</html>')],
        ])
        const snapshot = await readSpotify('https://spotify.link/abc')
        expect(snapshot).toEqual({
            url: 'https://open.spotify.com/album/1A2GTWGtFfWp7KSQTwWOyo',
            title: 'Some Album',
            subtitle: 'Album',
            imageUrl: 'https://i.scdn.co/image/cover',
            items: [],
        })
        await expect(readSpotify('https://open.spotify.com/user/someone')).rejects.toThrow(/playlist, album/)
    })

    test('Apple Music reads og tags and JSON-LD tracks', async () => {
        fakeFetch([
            ['music.apple.com/us/playlist/todays-hits/pl.f4d1', respond(`<html><head>
<meta property="og:title" content="Today&#39;s Hits on Apple Music">
<meta property="og:image" content="https://is1-ssl.mzstatic.com/image/cover.jpg">
<script type="application/ld+json">{"@type":"MusicPlaylist","track":[{"name":"VOGUE","byArtist":{"name":"Don Toliver"},"url":"https://music.apple.com/us/song/vogue/1"}]}</script>
</head></html>`)],
        ])
        const snapshot = await readAppleMusic('https://music.apple.com/us/playlist/todays-hits/pl.f4d1?ls=1')
        expect(snapshot).toEqual({
            url: 'https://music.apple.com/us/playlist/todays-hits/pl.f4d1',
            title: "Today's Hits",
            subtitle: 'Playlist',
            imageUrl: 'https://is1-ssl.mzstatic.com/image/cover.jpg',
            items: [{ id: '0', title: 'VOGUE', subtitle: 'Don Toliver', link: 'https://music.apple.com/us/song/vogue/1' }],
        })
        await expect(readAppleMusic('https://music.apple.com/us/browse')).rejects.toThrow(/playlist, album/)
    })

    test('Letterboxd reads films from RSS, skipping lists, repeats and off-host posters', async () => {
        const calls = fakeFetch([['letterboxd.com/dave/rss/', respond(LETTERBOXD_RSS)]])
        const snapshot = await readLetterboxd('https://letterboxd.com/Dave/films/')
        expect(calls).toEqual(['https://letterboxd.com/dave/rss/'])
        expect(snapshot.url).toBe('https://letterboxd.com/dave/')
        expect(snapshot.items).toEqual([
            {
                id: '1170608',
                title: 'Dune: Part Three',
                subtitle: '★★½',
                imageUrl: 'https://a.ltrbxd.com/resized/film-poster/dune.jpg?v=1',
                link: 'https://letterboxd.com/dave/film/dune-part-three/',
            },
            {
                id: 'The Holy Boy|2025',
                title: 'The Holy Boy',
                subtitle: '2025',
                imageUrl: '',
                link: 'https://letterboxd.com/dave/film/the-holy-boy/',
            },
        ])
        await expect(readLetterboxd('https://letterboxd.com/film/dune/')).rejects.toThrow(/profile link/)
    })

    test('Steam and Letterboxd accept a typed username and say when it does not exist', async () => {
        const calls = fakeFetch([
            ['steamcommunity.com/id/gaben/', respond(steamXml([['Control', 870780, '8.7']]))],
            ['steamcommunity.com/profiles/76561197960434622/', respond(steamXml([['Control', 870780, '8.7']]))],
            ['steamcommunity.com/id/nobody/', respond('<response><error>nope</error></response>')],
            ['letterboxd.com/dave/rss/', respond(LETTERBOXD_RSS)],
        ])
        await expect(readSteam('@gaben')).resolves.toMatchObject({ title: 'Most played on Steam' })
        await expect(readSteam('76561197960434622')).resolves.toMatchObject({ title: 'Most played on Steam' })
        await expect(readSteam('nobody')).rejects.toThrow("We couldn't find @nobody on Steam")
        await expect(readLetterboxd('@Dave')).resolves.toMatchObject({ url: 'https://letterboxd.com/dave/' })
        await expect(readLetterboxd('ghost')).rejects.toThrow("We couldn't find @ghost on Letterboxd.")
        expect(calls).toContain('https://steamcommunity.com/id/gaben/?xml=1')
        expect(calls).toContain('https://steamcommunity.com/profiles/76561197960434622/?xml=1')
    })

    test('Letterboxd follows boxd.it and rejects empty feeds', async () => {
        fakeFetch([
            ['boxd.it/abc', respond('', 302, 'https://letterboxd.com/empty/')],
            ['letterboxd.com/empty/rss/', respond('<rss><channel></channel></rss>')],
        ])
        await expect(readLetterboxd('https://boxd.it/abc')).rejects.toThrow(/any films/)
    })

    test('Goodreads reads favorite books with full-size covers', async () => {
        fakeFetch([['goodreads.com/user/show/4085451', respond(GOODREADS_PAGE)]])
        const snapshot = await readGoodreads('https://www.goodreads.com/user/show/4085451-brad-dickason')
        expect(snapshot.url).toBe('https://www.goodreads.com/user/show/4085451')
        expect(snapshot.title).toBe('Favorite books')
        expect(snapshot.subtitle).toBe('Brad Dickason')
        expect(snapshot.items).toEqual([
            {
                id: '1202',
                title: 'Freakonomics',
                subtitle: 'Steven D. Levitt',
                imageUrl: 'https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/1550917827l/1202.jpg',
                link: 'https://www.goodreads.com/book/show/1202',
            },
            {
                id: '22328',
                title: 'Neuromancer',
                subtitle: 'William Gibson',
                imageUrl: 'https://i.gr-assets.com/x/22328.jpg',
                link: 'https://www.goodreads.com/book/show/22328',
            },
        ])
    })

    test('Goodreads explains private profiles and other links', async () => {
        fakeFetch([['goodreads.com/user/show/1', respond('<html>Sign in to see this profile</html>')]])
        await expect(readGoodreads('goodreads.com/user/show/1')).rejects.toThrow(/public/)
        await expect(readGoodreads('https://www.goodreads.com/book/show/1')).rejects.toThrow(/profile link/)
    })

    test('YouTube normalizes video, short and playlist links through oEmbed', async () => {
        const calls = fakeFetch([
            ['/oembed', respond({ title: 'lofi hip hop radio', author_name: 'Lofi Girl', thumbnail_url: 'https://i.ytimg.com/vi/jfKfPfyJRdk/hqdefault.jpg' })],
        ])
        const snapshot = await readYouTube('https://youtu.be/jfKfPfyJRdk?si=x')
        expect(calls[0]).toBe(
            'https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DjfKfPfyJRdk'
        )
        expect(snapshot.items[0]).toEqual({
            id: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
            title: 'lofi hip hop radio',
            subtitle: 'Lofi Girl',
            imageUrl: 'https://i.ytimg.com/vi/jfKfPfyJRdk/hqdefault.jpg',
            link: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
        })
        expect((await readYouTube('https://www.youtube.com/shorts/abcdefghijk')).url).toBe(
            'https://www.youtube.com/watch?v=abcdefghijk'
        )
        expect((await readYouTube('https://www.youtube.com/playlist?list=PL1234567890')).url).toBe(
            'https://www.youtube.com/playlist?list=PL1234567890'
        )
        await expect(readYouTube('https://www.youtube.com/@channel')).rejects.toThrow(/video or playlist/)
    })

    test('YouTube explains private videos', async () => {
        fakeFetch([['/oembed', respond('Unauthorized', 401)]])
        await expect(readYouTube('https://www.youtube.com/watch?v=jfKfPfyJRdk')).rejects.toThrow(/public/)
    })

    test('Strava reads a public activity from its link, share link or embed code', async () => {
        const page = '<meta property="og:title" content="Phoenix, South Mountain Park/Preserve | Strava">'
        const calls = fakeFetch([
            ['strava.app.link/abc', respond('', 307, 'https://www.strava.com/activities/10975141863?share_sig=x')],
            ['www.strava.com/activities/10975141863', respond(page)],
        ])
        const expected = {
            url: 'https://www.strava.com/activities/10975141863',
            title: 'Phoenix, South Mountain Park/Preserve',
            embedUrl: 'https://strava-embeds.com/activity/10975141863',
            items: [],
        }
        await expect(readStrava('https://strava.app.link/abc')).resolves.toEqual(expected)
        await expect(readStrava('https://www.strava.com/activities/10975141863/overview')).resolves.toEqual(expected)
        await expect(readStrava('https://strava-embeds.com/activity/10975141863')).resolves.toEqual(expected)
        await expect(
            readStrava('<div class="strava-embed-placeholder" data-embed-type="activity" data-embed-id="10975141863" data-style="standard"></div>')
        ).resolves.toEqual(expected)
        expect(calls.some((url) => url.includes('strava.app.link'))).toBe(true)
    })

    test('Strava finds the activity in a share page that does not redirect', async () => {
        fakeFetch([
            ['strava.app.link/page', respond('<a href="https://www.strava.com/activities/42?utm=1">Open</a>')],
            ['www.strava.com/activities/42', respond('<meta property="og:title" content="Morning Run | Strava">')],
        ])
        await expect(readStrava('https://strava.app.link/page')).resolves.toMatchObject({ title: 'Morning Run' })
    })

    test('Strava rejects private, deleted and unrelated activity links', async () => {
        fakeFetch([
            ['www.strava.com/activities/7', respond('', 302, 'https://www.strava.com/register/free')],
            ['www.strava.com/register/free', respond('<html>Sign up</html>')],
            ['www.strava.com/activities/8', respond('gone', 404)],
            ['strava.app.link/nothing', respond('<html>Open the app</html>')],
        ])
        await expect(readStrava('https://www.strava.com/activities/7')).rejects.toThrow(/private/)
        await expect(readStrava('https://www.strava.com/activities/8')).rejects.toThrow(/couldn't find/)
        await expect(readStrava('https://strava.app.link/nothing')).rejects.toThrow(/isn't a Strava activity/)
        await expect(readStrava('https://www.strava.com/dashboard')).rejects.toThrow(/Copy link/)
        await expect(readStrava('https://evil.example/activities/1')).rejects.toThrow(/Copy link/)
    })

    test('Strava keeps only the profile link', async () => {
        fakeFetch([['www.strava.com/athletes/', respond('<html></html>')]])
        await expect(readStrava('strava.com/athletes/227615?ref=x')).resolves.toEqual({
            url: 'https://www.strava.com/athletes/227615',
            title: 'On Strava',
            items: [],
        })
    })

    test('Strava keeps the widget from pasted embed code', async () => {
        fakeFetch([['www.strava.com/athletes/', respond('<html></html>')]])
        const code = "<iframe height='160' width='300' frameborder='0' allowtransparency='true' scrolling='no' " +
            "src='https://www.strava.com/athletes/227615/activity-summary/0f3a9c1b2d4e5f60718293a4b5c6d7e8f9a0b1c2'></iframe>"
        await expect(readStrava(code)).resolves.toEqual({
            url: 'https://www.strava.com/athletes/227615',
            title: 'On Strava',
            items: [],
            embedUrl: 'https://www.strava.com/athletes/227615/activity-summary/0f3a9c1b2d4e5f60718293a4b5c6d7e8f9a0b1c2',
        })
        await expect(readStrava('https://www.strava.com/athletes/1/latest-runs/abc123def')).resolves.toMatchObject({
            embedUrl: 'https://www.strava.com/athletes/1/latest-runs/abc123def',
        })
        await expect(readStrava('<iframe src="https://evil.example/athletes/1/latest-runs/abc123"></iframe>')).rejects.toThrow(/Strava/)
        await expect(readStrava('https://www.strava.com/athletes/1/settings/abc123def')).rejects.toThrow(/Copy link/)
    })

    test('Strava rejects a missing profile or widget but not a slow or guarded one', async () => {
        fakeFetch([
            ['/athletes/404', respond('gone', 404)],
            ['/athletes/403', respond('nope', 403)],
        ])
        await expect(readStrava('https://www.strava.com/athletes/404')).rejects.toThrow(/couldn't find/)
        await expect(readStrava('https://www.strava.com/athletes/403')).resolves.toMatchObject({
            url: 'https://www.strava.com/athletes/403',
        })
    })
})

describe('integration hub routes', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        delete process.env.APPLE_MUSIC_ENABLED
    })

    afterEach(() => {
        setIntegrationFetch(null)
        setPinterestBoardFetch(null)
    })

    test('config lists apps in hub order and hides Apple Music behind its flag', async () => {
        const off = await request(app).get('/auth/integrations/config').expect(200)
        expect(off.body.providers).toEqual(['steam', 'pinterest', 'spotify', 'letterboxd', 'goodreads', 'youtube', 'strava'])
        process.env.APPLE_MUSIC_ENABLED = 'true'
        const on = await request(app).get('/auth/integrations/config').expect(200)
        expect(on.body.providers).toContain('appleMusic')
    })

    test('connects, replaces and removes apps, with at most two on the card', async () => {
        const user = await registerAndLogin(app)
        fakeFetch([
            ['steamcommunity.com', respond(steamXml([['Control', 870780, '8.7']]))],
            ['/oembed', respond({ title: 'Video', author_name: 'Me', thumbnail_url: 'https://i.ytimg.com/vi/x/hq.jpg' })],
            ['www.strava.com/athletes/', respond('<html></html>')],
        ])

        const steam = await request(app)
            .put('/auth/integrations/steam')
            .set(authHeader(user.accessToken))
            .send({ url: 'https://steamcommunity.com/id/gaben' })
            .expect(200)
        expect(steam.body.user.integrations).toHaveLength(1)
        expect(steam.body.user.integrations[0]).toMatchObject({ provider: 'steam', title: 'Most played on Steam' })
        expect(steam.body.user.password).toBeUndefined()

        await request(app)
            .put('/auth/integrations/steam')
            .set(authHeader(user.accessToken))
            .send({ url: 'https://steamcommunity.com/id/gaben' })
            .expect(200)

        await request(app)
            .put('/auth/integrations/strava')
            .set(authHeader(user.accessToken))
            .send({ url: 'https://www.strava.com/athletes/1' })
            .expect(200)

        const fillers = ['letterboxd', 'goodreads', 'spotify'].slice(0, MAX_CARD_INTEGRATIONS - 2)
        await User.updateOne(
            { _id: user.id },
            { $push: { integrations: { $each: fillers.map((provider) => ({ provider, url: `https://example.com/${provider}` })) } } }
        )

        const full = await request(app)
            .put('/auth/integrations/youtube')
            .set(authHeader(user.accessToken))
            .send({ url: 'https://youtu.be/jfKfPfyJRdk' })
            .expect(409)
        expect(full.body.error.message).toMatch(/Remove one/)

        const pinterest = await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ pinterestBoardUrl: 'https://www.pinterest.com/padpal/memes/' })
            .expect(409)
        expect(pinterest.body.error.message).toMatch(new RegExp(`${MAX_CARD_INTEGRATIONS} apps`))

        const removed = await request(app)
            .delete('/auth/integrations/strava')
            .set(authHeader(user.accessToken))
            .expect(200)
        expect(removed.body.user.integrations.map((entry) => entry.provider)).toEqual(['steam', ...fillers])

        const saved = await User.findById(user.id)
        expect(saved.integrations[0].fetchedAt).toBeInstanceOf(Date)

        const loaded = await request(app)
            .post('/feed/getUser')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(200)
        expect(loaded.body.user.integrations[0].items[0].title).toBe('Control')
    })

    test('the Pinterest board counts toward the limit', async () => {
        const user = await registerAndLogin(app)
        await User.updateOne(
            { _id: user.id },
            {
                pinterestBoard: { url: 'https://www.pinterest.com/a/b/', pins: [] },
                integrations: ['strava', 'letterboxd', 'goodreads']
                    .slice(0, MAX_CARD_INTEGRATIONS - 1)
                    .map((provider) => ({ provider, url: `https://example.com/${provider}` })),
            }
        )
        const res = await request(app)
            .put('/auth/integrations/steam')
            .set(authHeader(user.accessToken))
            .send({ url: 'https://steamcommunity.com/id/gaben' })
            .expect(409)
        expect(res.body.error.message).toMatch(new RegExp(`${MAX_CARD_INTEGRATIONS} apps`))
    })

    test('rejects unknown apps, flagged-off Apple Music, bad links and signed-out callers', async () => {
        const user = await registerAndLogin(app)
        await request(app)
            .put('/auth/integrations/discord')
            .set(authHeader(user.accessToken))
            .send({ url: 'https://discord.com' })
            .expect(404)
        await request(app)
            .put('/auth/integrations/appleMusic')
            .set(authHeader(user.accessToken))
            .send({ url: 'https://music.apple.com/us/album/x/1' })
            .expect(404)
        await request(app)
            .put('/auth/integrations/pinterest')
            .set(authHeader(user.accessToken))
            .send({ url: 'https://www.pinterest.com/a/b/' })
            .expect(404)
        await request(app)
            .delete('/auth/integrations/pinterest')
            .set(authHeader(user.accessToken))
            .expect(404)
        await request(app)
            .put('/auth/integrations/strava')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(400)
        await request(app)
            .put('/auth/integrations/strava')
            .set(authHeader(user.accessToken))
            .send({ url: 'https://evil.example/athletes/1' })
            .expect(400)
        await request(app)
            .put('/auth/integrations/strava')
            .send({ url: 'https://www.strava.com/athletes/1' })
            .expect(401)
    })
})

describe('daily integration refresh', () => {
    const { refreshStaleIntegrations, STALE_AFTER_MS } = require('../helpers/integrationRefresh')

    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        delete process.env.CRON_SECRET
    })

    afterEach(() => {
        setIntegrationFetch(null)
        setPinterestBoardFetch(null)
    })

    test('re-reads stale snapshots, keeps old data on failure, and skips fresh ones and Strava', async () => {
        const now = new Date('2026-12-13T10:00:00Z')
        const old = new Date(now.getTime() - STALE_AFTER_MS - 1000)
        const fresh = new Date(now.getTime() - 1000)
        const stale = await User.create({
            email: 'stale@padpal.test',
            username: 'stale',
            password: 'Password123!',
            integrations: [
                { provider: 'steam', url: 'https://steamcommunity.com/id/gaben/', items: [], fetchedAt: old },
                { provider: 'letterboxd', url: 'https://letterboxd.com/gone/', title: 'Recently watched', items: [{ id: 'x', title: 'Old film' }], fetchedAt: old },
                { provider: 'strava', url: 'https://www.strava.com/athletes/1', fetchedAt: old },
            ],
        })
        await User.create({
            email: 'fresh@padpal.test',
            username: 'fresh',
            password: 'Password123!',
            integrations: [{ provider: 'steam', url: 'https://steamcommunity.com/id/other/', items: [], fetchedAt: fresh }],
        })
        const calls = fakeFetch([
            ['steamcommunity.com/id/gaben/', respond(steamXml([['Control', 870780, '8.7']]))],
            ['www.strava.com/athletes/1', respond('<html></html>')],
        ])

        const result = await refreshStaleIntegrations({ now })

        expect(result).toEqual({ refreshed: 2, failed: 1, broken: 1 })
        expect(calls.some((url) => url.includes('/id/other/'))).toBe(false)
        const saved = await User.findById(stale._id).lean()
        const byProvider = Object.fromEntries(saved.integrations.map((entry) => [entry.provider, entry]))
        expect(byProvider.steam.items.map((item) => item.title)).toEqual(['Control'])
        expect(byProvider.steam.fetchedAt).toEqual(now)
        expect(byProvider.letterboxd.items.map((item) => item.title)).toEqual(['Old film'])
        expect(byProvider.letterboxd).toMatchObject({ fetchedAt: now, brokenAt: now, brokenReason: 'gone', failCount: 1 })
        expect(byProvider.strava.fetchedAt).toEqual(now)
    })

    test('a site that does not answer is retried, marked unreachable on day three, and recovers', async () => {
        const day = 24 * 60 * 60 * 1000
        const start = new Date('2026-12-13T10:00:00Z')
        const user = await User.create({
            email: 'slow@padpal.test',
            username: 'slow',
            password: 'Password123!',
            integrations: [{ provider: 'steam', url: 'https://steamcommunity.com/id/gaben/', items: [], fetchedAt: new Date(start.getTime() - day) }],
        })
        const steam = async () => (await User.findById(user._id).lean()).integrations[0]
        fakeFetch([['steamcommunity.com', respond('busy', 503)]])

        await refreshStaleIntegrations({ now: start })
        expect(await steam()).toMatchObject({ failCount: 1 })
        expect((await steam()).brokenAt).toBeUndefined()
        await refreshStaleIntegrations({ now: new Date(start.getTime() + day) })
        const third = new Date(start.getTime() + 2 * day)
        await refreshStaleIntegrations({ now: third })
        expect(await steam()).toMatchObject({ failCount: 3, brokenAt: third, brokenReason: 'unreachable' })

        fakeFetch([['steamcommunity.com', respond(steamXml([['Control', 870780, '8.7']]))]])
        await refreshStaleIntegrations({ now: new Date(start.getTime() + 3 * day) })
        const healed = await steam()
        expect(healed.brokenAt).toBeUndefined()
        expect(healed.failCount).toBeUndefined()
        expect(healed.items).toHaveLength(1)
    })

    test('a deleted Pinterest board is marked broken and hidden from other people', async () => {
        const now = new Date('2026-12-13T10:00:00Z')
        const owner = await registerAndLogin(app, { email: 'owner@test.com', phone: '5551110001' })
        const viewer = await registerAndLogin(app, { email: 'viewer@test.com', phone: '5551110002' })
        await User.updateOne(
            { _id: owner.id },
            {
                $set: {
                    pinterestBoard: { url: 'https://www.pinterest.com/padpal/mood-board/', pins: [], fetchedAt: new Date(0) },
                    integrations: [
                        { provider: 'letterboxd', url: 'https://letterboxd.com/gone/', items: [], fetchedAt: now, brokenAt: now, brokenReason: 'gone' },
                        { provider: 'youtube', url: 'https://www.youtube.com/watch?v=x', items: [], fetchedAt: now },
                    ],
                },
            }
        )
        setPinterestBoardFetch(async () => respond('gone', 404))

        await refreshStaleIntegrations({ now })

        const saved = await User.findById(owner.id).lean()
        expect(saved.pinterestBoard).toMatchObject({ brokenReason: 'gone', brokenAt: now })
        const seen = await request(app)
            .post('/feed/getUser')
            .set(authHeader(viewer.accessToken))
            .send({ id: String(owner.id) })
            .expect(200)
        expect(seen.body.user.pinterestBoard).toBeUndefined()
        expect(seen.body.user.integrations.map((entry) => entry.provider)).toEqual(['youtube'])
        expect(seen.body.user.integrations[0].failCount).toBeUndefined()
        const own = await request(app)
            .post('/feed/getUser')
            .set(authHeader(owner.accessToken))
            .send({})
            .expect(200)
        expect(own.body.user.integrations.map((entry) => entry.provider)).toEqual(['letterboxd', 'youtube'])
        expect(own.body.user.pinterestBoard.brokenReason).toBe('gone')
    })

    test('the cron route refuses calls without the Vercel cron secret', async () => {
        await request(app).get('/cron/refreshIntegrations').expect(401)
        process.env.CRON_SECRET = 'test-secret'
        await request(app).get('/cron/refreshIntegrations').set('Authorization', 'Bearer wrong').expect(401)
        const ok = await request(app)
            .get('/cron/refreshIntegrations')
            .set('Authorization', 'Bearer test-secret')
            .expect(200)
        expect(ok.body).toEqual({ refreshed: 0, failed: 0, broken: 0 })
    })
})
