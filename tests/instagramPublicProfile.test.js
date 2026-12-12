const {
    MAX_SNAPSHOT,
    fetchInstagramPublicProfile,
    normalizeInstagramHandle,
} = require('../helpers/instagramPublicProfile')

/**
 * Builds a minimal fetch Response stand-in.
 * @param init - status, json body or text body.
 * @returns The fake response.
 */
function fakeResponse({ status = 200, json, text = '' }) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => {
            if (json === undefined) throw new SyntaxError('not json')
            return json
        },
        text: async () => text,
    }
}

/**
 * Builds timeline edges with distinct shortcodes.
 * @param count - Number of edges.
 * @returns The edges.
 */
function edges(count) {
    return Array.from({ length: count }, (_, i) => ({
        node: { id: `m${i}`, shortcode: `SC${i}`, display_url: `https://cdn.test/${i}.jpg` },
    }))
}

describe('normalizeInstagramHandle', () => {
    test('strips @, trims and lowercases', () => {
        expect(normalizeInstagramHandle('  @Alex.Moves_ ')).toBe('alex.moves_')
    })

    test.each(['', 'has space', 'a'.repeat(31), 'emoji😀'])('rejects %p with 400', (raw) => {
        expect(() => normalizeInstagramHandle(raw)).toThrow(
            expect.objectContaining({ status: 400 })
        )
    })
})

describe('fetchInstagramPublicProfile', () => {
    let fetchSpy

    beforeEach(() => {
        fetchSpy = jest.spyOn(global, 'fetch')
    })

    afterEach(() => {
        fetchSpy.mockRestore()
    })

    test('uses the web profile API and caps the media snapshot', async () => {
        // Arrange
        fetchSpy.mockResolvedValueOnce(
            fakeResponse({
                json: {
                    data: {
                        user: {
                            id: '42',
                            username: 'AlexMoves',
                            biography: 'padpal-1234',
                            is_private: false,
                            edge_owner_to_timeline_media: { edges: edges(MAX_SNAPSHOT + 3) },
                        },
                    },
                },
            })
        )

        // Act
        const profile = await fetchInstagramPublicProfile('@alexmoves')

        // Assert
        expect(fetchSpy).toHaveBeenCalledTimes(1)
        expect(fetchSpy.mock.calls[0][0]).toContain('web_profile_info/?username=alexmoves')
        expect(profile).toMatchObject({
            providerUserId: '42',
            handle: 'alexmoves',
            biography: 'padpal-1234',
            isPrivate: false,
        })
        expect(profile.media).toHaveLength(MAX_SNAPSHOT)
        expect(profile.media[0]).toEqual({
            id: 'm0',
            permalink: 'https://www.instagram.com/p/SC0/',
            thumbnailUrl: 'https://cdn.test/0.jpg',
        })
    })

    test('falls back to embedded page JSON when the API is blocked', async () => {
        // Arrange
        const shared = { user: { pk: 7, username: 'alexmoves', bio: 'hello', isPrivate: true } }
        fetchSpy
            .mockResolvedValueOnce(fakeResponse({ status: 429 }))
            .mockResolvedValueOnce(
                fakeResponse({
                    text: `<script>window._sharedData = ${JSON.stringify(shared)};</script>`,
                })
            )

        // Act
        const profile = await fetchInstagramPublicProfile('alexmoves')

        // Assert
        expect(fetchSpy.mock.calls[1][0]).toBe('https://www.instagram.com/alexmoves/')
        expect(profile).toMatchObject({
            providerUserId: '7',
            biography: 'hello',
            isPrivate: true,
            media: [],
        })
    })

    test('regex-parses the page when there is no embedded JSON', async () => {
        // Arrange
        const html = [
            '"profilePage_99"',
            '"biography":"line one\\nsays \\"hi\\""',
            '"is_private":false',
            '"shortcode":"AAA"',
            '"shortcode":"AAA"',
            '"shortcode":"BBB"',
        ].join(',')
        fetchSpy
            .mockRejectedValueOnce(new Error('ECONNRESET'))
            .mockResolvedValueOnce(fakeResponse({ text: html }))

        // Act
        const profile = await fetchInstagramPublicProfile('alexmoves')

        // Assert
        expect(profile).toEqual({
            providerUserId: '99',
            handle: 'alexmoves',
            biography: 'line one\nsays "hi"',
            isPrivate: false,
            media: [
                { id: 'AAA', permalink: 'https://www.instagram.com/p/AAA/', thumbnailUrl: '' },
                { id: 'BBB', permalink: 'https://www.instagram.com/p/BBB/', thumbnailUrl: '' },
            ],
        })
    })

    test('reports a missing profile as 404', async () => {
        fetchSpy
            .mockResolvedValueOnce(fakeResponse({ status: 404 }))
            .mockResolvedValueOnce(fakeResponse({ status: 404 }))

        await expect(fetchInstagramPublicProfile('nobody')).rejects.toMatchObject({
            status: 404,
            message: 'Instagram profile not found',
        })
    })

    test('reports a login wall as 502', async () => {
        fetchSpy
            .mockResolvedValueOnce(fakeResponse({ json: {} }))
            .mockResolvedValueOnce(fakeResponse({ text: '<html>Login • Instagram</html>' }))

        await expect(fetchInstagramPublicProfile('alexmoves')).rejects.toMatchObject({
            status: 502,
        })
    })

    test('reports an unreachable Instagram as 502', async () => {
        fetchSpy.mockRejectedValue(new Error('getaddrinfo ENOTFOUND'))

        await expect(fetchInstagramPublicProfile('alexmoves')).rejects.toMatchObject({
            status: 502,
            message: 'getaddrinfo ENOTFOUND',
        })
    })
})
