const request = require('supertest')
const { app } = require('../app')
const User = require('../models/userModels')
const { formatFeedResponse } = require('../helpers/feedScoring')
const { setPinterestBoardFetch } = require('../helpers/pinterestBoard')
const {
    authHeader,
    clearDb,
    registerAndLogin,
    startTestDb,
    stopTestDb,
} = require('./helpers')

function pin(id, imageHost = 'i.pinimg.com') {
    return {
        id,
        description: id === '424605071136961057' ? 'women&#8217;s fashion &amp; light' : 'A pin',
        images: {
            '236x': { url: `https://${imageHost}/236x/${id}.jpg` },
        },
    }
}

function boardPayload(pins) {
    return {
        status: 'success',
        data: {
            board: { name: 'Roommate mood' },
            pins,
        },
    }
}

function jsonResponse(body, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => null },
        json: async () => body,
    }
}

describe('Pinterest board snapshot', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
        setPinterestBoardFetch(null)
    })

    afterEach(() => {
        setPinterestBoardFetch(null)
    })

    test('saves the latest ten public pins and returns them on the profile', async () => {
        const user = await registerAndLogin(app)
        const calls = []
        const pins = Array.from({ length: 12 }, (_, index) =>
            pin(String(424605071136961000 + index))
        )
        pins[0].description = 'women&#8217;s fashion &amp; light'
        pins.push(pin('not-an-id'))
        pins.push(pin('424605071136961099', 'evil.example'))

        setPinterestBoardFetch(async (url) => {
            calls.push(String(url))
            return jsonResponse(boardPayload(pins))
        })

        const res = await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ pinterestBoardUrl: 'https://www.pinterest.com/PadPal/Roommate-Mood/?invite=1' })
            .expect(200)

        expect(calls).toEqual([
            'https://widgets.pinterest.com/v3/pidgets/boards/padpal/roommate-mood/pins/',
        ])
        expect(res.body.user.pinterestBoard.url).toBe(
            'https://www.pinterest.com/padpal/roommate-mood/'
        )
        expect(res.body.user.pinterestBoard.name).toBe('Roommate mood')
        expect(res.body.user.pinterestBoard.owner).toBe('padpal')
        expect(res.body.user.pinterestBoard.pins).toHaveLength(10)
        expect(res.body.user.pinterestBoard.pins[0]).toEqual({
            id: '424605071136961000',
            imageUrl: 'https://i.pinimg.com/236x/424605071136961000.jpg',
            link: 'https://www.pinterest.com/pin/424605071136961000/',
            description: 'women’s fashion & light',
        })

        const saved = await User.findById(user.id)
        expect(saved.pinterestBoard.pins).toHaveLength(10)
        expect(saved.pinterestBoard.fetchedAt).toBeInstanceOf(Date)

        const loaded = await request(app)
            .post('/feed/getUser')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(200)
        expect(loaded.body.user.pinterestBoard.pins).toHaveLength(10)

        const feed = formatFeedResponse([
            {
                email: user.email,
                score: 1,
                userImages: [],
                pinterestBoard: saved.toObject().pinterestBoard,
            },
        ])
        expect(feed.compatibleUsers[user.email].pinterestBoard.name).toBe('Roommate mood')
    })

    test('follows a pin.it link only onto a Pinterest board', async () => {
        const user = await registerAndLogin(app)
        const calls = []
        setPinterestBoardFetch(async (url) => {
            calls.push(String(url))
            if (String(url).includes('pin.it')) {
                return {
                    ok: false,
                    status: 302,
                    headers: {
                        get: (name) =>
                            String(name).toLowerCase() === 'location'
                                ? 'https://www.pinterest.com/padpal/memes/'
                                : null,
                    },
                    json: async () => ({}),
                }
            }
            return jsonResponse(boardPayload([pin('424605071136961057')]))
        })

        const res = await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ pinterestBoardUrl: 'https://pin.it/abc123' })
            .expect(200)

        expect(calls[0]).toBe('https://pin.it/abc123')
        expect(calls[1]).toBe(
            'https://widgets.pinterest.com/v3/pidgets/boards/padpal/memes/pins/'
        )
        expect(res.body.user.pinterestBoard.url).toBe('https://www.pinterest.com/padpal/memes/')
        expect(res.body.user.pinterestBoard.pins).toHaveLength(1)
    })

    test('follows a pin.it link through the Pinterest shortener', async () => {
        const user = await registerAndLogin(app)
        const calls = []
        setPinterestBoardFetch(async (url) => {
            calls.push(String(url))
            const target = String(url)
            if (target.includes('pin.it')) {
                return {
                    ok: false,
                    status: 308,
                    headers: {
                        get: (name) =>
                            String(name).toLowerCase() === 'location'
                                ? 'https://api.pinterest.com/url_shortener/abc123/redirect/'
                                : null,
                    },
                    json: async () => ({}),
                }
            }
            if (target.includes('api.pinterest.com')) {
                return {
                    ok: false,
                    status: 302,
                    headers: {
                        get: (name) =>
                            String(name).toLowerCase() === 'location'
                                ? 'https://www.pinterest.com/padpal/clothez/?invite_code=abc&sender=1'
                                : null,
                    },
                    json: async () => ({}),
                }
            }
            return jsonResponse(boardPayload([pin('424605071136961057')]))
        })

        const res = await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ pinterestBoardUrl: 'https://pin.it/abc123' })
            .expect(200)

        expect(calls).toEqual([
            'https://pin.it/abc123',
            'https://api.pinterest.com/url_shortener/abc123/redirect/',
            'https://widgets.pinterest.com/v3/pidgets/boards/padpal/clothez/pins/',
        ])
        expect(res.body.user.pinterestBoard.url).toBe(
            'https://www.pinterest.com/padpal/clothez/'
        )
    })

    test('rejects links that are not a public board and never fetches them', async () => {
        const user = await registerAndLogin(app)
        const calls = []
        setPinterestBoardFetch(async (url) => {
            calls.push(String(url))
            return jsonResponse(boardPayload([]))
        })

        const cases = [
            ['https://example.com/padpal/mood', 'Paste a link from pinterest.com.'],
            ['https://www.pinterest.com/pin/424605071136961057/', 'single pin'],
            ['https://www.pinterest.com/padpal/', 'profile'],
            ['http://127.0.0.1/padpal/mood', 'Paste a link from pinterest.com.'],
            ['https://widgets.pinterest.com/v3/pidgets/boards/padpal/mood/pins/', 'board link'],
        ]

        for (const [pinterestBoardUrl, snippet] of cases) {
            const res = await request(app)
                .patch('/auth/profile')
                .set(authHeader(user.accessToken))
                .send({ pinterestBoardUrl })
                .expect(400)
            expect(res.body.error.message).toEqual(expect.stringContaining(snippet))
        }
        expect(calls).toEqual([])

        const saved = await User.findById(user.id)
        expect(saved.pinterestBoard).toBeFalsy()
    })

    test('does not follow a short link off Pinterest', async () => {
        const user = await registerAndLogin(app)
        const calls = []
        setPinterestBoardFetch(async (url) => {
            calls.push(String(url))
            return {
                ok: false,
                status: 302,
                headers: {
                    get: (name) =>
                        String(name).toLowerCase() === 'location'
                            ? 'https://evil.example/internal'
                            : null,
                },
                json: async () => ({}),
            }
        })

        const res = await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ pinterestBoardUrl: 'https://pin.it/nope' })
            .expect(400)

        expect(res.body.error.message).toMatch(/did not lead to a Pinterest board/)
        expect(calls).toEqual(['https://pin.it/nope'])
        const saved = await User.findById(user.id)
        expect(saved.pinterestBoard).toBeFalsy()
    })

    test('clears the saved board', async () => {
        const user = await registerAndLogin(app)
        setPinterestBoardFetch(async () => jsonResponse(boardPayload([pin('424605071136961057')])))

        await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ pinterestBoardUrl: 'pinterest.com/padpal/mood-board' })
            .expect(200)

        const cleared = await request(app)
            .patch('/auth/profile')
            .set(authHeader(user.accessToken))
            .send({ pinterestBoardUrl: '' })
            .expect(200)

        expect(cleared.body.user.pinterestBoard).toBeNull()
        const saved = await User.findById(user.id)
        expect(saved.pinterestBoard).toBeFalsy()
        expect(saved.bio).toBeFalsy()
    })
})
