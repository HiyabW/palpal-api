const User = require('../models/userModels')
const { buildFeedPipeline } = require('../helpers/feedScoring')
const { locationFieldsFor } = require('../helpers/neighborhoods')
const { clearDb, startTestDb, stopTestDb } = require('./helpers')

const today = new Date(2026, 11, 10, 15, 0, 0)
const moveIn = new Date('2030-06-01T00:00:00.000Z')
const birthday = new Date(2001, 5, 15)

function candidate(email, isVerified) {
    return new User({
        email,
        password: 'testpass',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: birthday,
        agePreferences: [{ min: 18, max: 40 }],
        budget: [{ min: 1000, max: 2000 }],
        expectedMoveOut: moveIn,
        hobbies: ['Cooking'],
        leaseType: ['Monthly'],
        isVerified,
        ...locationFieldsFor('venice'),
    })
}

describe('verified feed filter', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('on keeps only verified people, off keeps everyone', async () => {
        const viewer = new User({
            email: 'viewer@padpal.dev',
            password: 'testpass',
            gender: 'Woman',
            genderPreferences: ['Women'],
            age: birthday,
            agePreferences: [{ min: 18, max: 40 }],
            budget: [{ min: 1000, max: 2000 }],
            expectedMoveOut: moveIn,
            hobbies: ['Cooking'],
            leaseType: ['Monthly'],
            verifiedOnly: true,
            ...locationFieldsFor('santa-monica'),
        })
        await viewer.save()
        await candidate('verified@padpal.dev', true).save()
        await candidate('unverified@padpal.dev', false).save()
        await User.syncIndexes()

        const verifiedOnly = await User.aggregate(buildFeedPipeline(viewer, today))
        expect(verifiedOnly.map((person) => person.email)).toEqual(['verified@padpal.dev'])

        viewer.verifiedOnly = false
        const everyone = await User.aggregate(buildFeedPipeline(viewer, today))
        expect(everyone.map((person) => person.email).sort()).toEqual([
            'unverified@padpal.dev',
            'verified@padpal.dev',
        ])
    })
})
