const request = require('supertest')
const User = require('../models/userModels')
const { app } = require('../app')
const { buildFeedPipeline } = require('../helpers/feedScoring')
const {
    ensureNeighborhoodsSeeded,
    listNeighborhoods,
    locationFieldsFor,
} = require('../helpers/neighborhoods')
const Neighborhood = require('../models/neighborhoodModels')
const {
    authHeader,
    clearDb,
    registerAndLogin,
    startTestDb,
    stopTestDb,
} = require('./helpers')

function futureMoveOut() {
    return new Date('2030-06-01')
}

async function savePlacedUser(email, neighborhoodId) {
    const user = new User({
        email,
        password: 'testpass',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: new Date('2000-01-15'),
        agePreferences: [{ min: 21, max: 40 }],
        budget: [{ min: 1000, max: 2000 }],
        expectedMoveOut: futureMoveOut(),
        hobbies: ['Cooking'],
        leaseType: ['Monthly'],
        ...locationFieldsFor(neighborhoodId),
    })
    await user.save()
    return user
}

describe('neighborhood locations', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('GET /locations/neighborhoods returns options persisted in Mongo', async () => {
        const user = await registerAndLogin(app)
        await Neighborhood.deleteMany({})
        expect(await Neighborhood.countDocuments()).toBe(0)

        const res = await request(app)
            .get('/locations/neighborhoods')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(Array.isArray(res.body.neighborhoods)).toBe(true)
        expect(res.body.neighborhoods.length).toBeGreaterThan(20)
        expect(await Neighborhood.countDocuments()).toBe(res.body.neighborhoods.length)
        expect(listNeighborhoods()).toHaveLength(res.body.neighborhoods.length)
        expect(res.body.neighborhoods[0]).toEqual(
            expect.objectContaining({
                id: expect.any(String),
                name: expect.any(String),
                metro: expect.stringMatching(/^(los-angeles|new-york)$/),
                city: expect.stringMatching(/^(Los Angeles|New York)$/),
                lat: expect.any(Number),
                lng: expect.any(Number),
            })
        )

        await ensureNeighborhoodsSeeded({ force: true })
        expect(await Neighborhood.countDocuments()).toBe(res.body.neighborhoods.length)
    })

    test('saving a neighborhood stores its metro point and city', async () => {
        const user = await registerAndLogin(app)

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({ neighborhoodId: 'santa-monica' })
            .expect(200)

        const profile = await request(app)
            .post('/feed/getUser')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(200)

        expect(profile.body.user.neighborhood).toBe('Santa Monica')
        expect(profile.body.user.neighborhoodId).toBe('santa-monica')
        expect(profile.body.user.metro).toBe('los-angeles')
        expect(profile.body.user.city).toEqual(['Los Angeles'])
        expect(profile.body.user.location.coordinates[0]).toBeCloseTo(-118.4912, 3)
    })

    test('unknown neighborhoods are rejected', async () => {
        const user = await registerAndLogin(app)
        const response = await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({ neighborhoodId: 'sawtelle' })
            .expect(400)

        expect(response.body.error.message).toMatch(/Los Angeles or New York/)
    })

    test('resolve snaps Sawtelle and rejects Chicago', async () => {
        const user = await registerAndLogin(app)
        const originalFetch = global.fetch
        global.fetch = jest.fn(async (url) => {
            const query = new URL(url).searchParams.get('q')
            if (String(query).toLowerCase().includes('chicago')) {
                return {
                    ok: true,
                    json: async () => [{ lat: '41.8781', lon: '-87.6298' }],
                }
            }
            return {
                ok: true,
                json: async () => [{ lat: '34.0394', lon: '-118.4456' }],
            }
        })

        try {
            const sawtelle = await request(app)
                .get('/locations/resolve')
                .query({ q: 'Sawtelle' })
                .set(authHeader(user.accessToken))
                .expect(200)
            expect(sawtelle.body.neighborhood.id).toBe('westwood')

            const chicago = await request(app)
                .get('/locations/resolve')
                .query({ q: 'Chicago' })
                .set(authHeader(user.accessToken))
                .expect(422)
            expect(chicago.body.error.message).toMatch(/Los Angeles and New York/)
        } finally {
            global.fetch = originalFetch
        }
    })

    test('the feed keeps nearby roommates and hides anyone past 10.5 miles', async () => {
        const viewer = await savePlacedUser('viewer@padpal.dev', 'santa-monica')
        await savePlacedUser('venice@padpal.dev', 'venice')
        await savePlacedUser('weho@padpal.dev', 'west-hollywood')
        await savePlacedUser('pasadena@padpal.dev', 'pasadena')
        await savePlacedUser('brooklyn@padpal.dev', 'williamsburg')
        await User.syncIndexes()

        const candidates = await User.aggregate(buildFeedPipeline(viewer, new Date('2026-01-01')))
        const emails = candidates.map((candidate) => candidate.email).sort()
        expect(emails).toEqual(['venice@padpal.dev', 'weho@padpal.dev'])

        const byEmail = Object.fromEntries(candidates.map((candidate) => [candidate.email, candidate.score]))
        expect(byEmail['venice@padpal.dev']).toBeGreaterThan(byEmail['weho@padpal.dev'])
        expect(byEmail['venice@padpal.dev'] - byEmail['weho@padpal.dev']).toBe(2)
    })
})
