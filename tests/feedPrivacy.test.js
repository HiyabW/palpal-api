const User = require('../models/userModels')
const { buildFeedPipeline, formatFeedResponse } = require('../helpers/feedScoring')
const { locationFieldsFor } = require('../helpers/neighborhoods')
const { clearDb, startTestDb, stopTestDb } = require('./helpers')

const today = new Date(2026, 11, 10, 15, 0, 0)
const moveIn = new Date('2030-06-01T00:00:00.000Z')
const birthday = new Date(2001, 5, 15)

const PRIVATE_KEYS = [
    'password',
    'phone',
    'phoneVerifiedAt',
    'pendingEmail',
    'emailChangeTokenHash',
    'emailChangeExpiresAt',
    'instagramBioChallenge',
    'identityVerifiedAt',
    'verifiedOnly',
    'theme',
    'lastActiveAt',
    'location',
]

/**
 * Builds an onboarded user who matches the other test user's preferences.
 * @param {object} overrides - Fields to set on top of the shared profile.
 * @returns {object} An unsaved User document.
 */
function person(overrides) {
    return new User({
        password: 'testpass',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: birthday,
        agePreferences: [{ min: 18, max: 40 }],
        budget: [{ min: 1000, max: 2000 }],
        expectedMoveOut: moveIn,
        hobbies: ['Cooking'],
        leaseType: ['Monthly'],
        ...locationFieldsFor('venice'),
        ...overrides,
    })
}

describe('feed privacy', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('feed candidates never include account or contact fields', async () => {
        const viewer = person({ email: 'viewer@padpal.dev' })
        await viewer.save()
        await person({
            email: 'candidate@padpal.dev',
            name: 'Casey',
            phone: '+13105550100',
            phoneVerifiedAt: today,
            pendingEmail: 'new@padpal.dev',
            emailChangeTokenHash: 'hash',
            emailChangeExpiresAt: today,
            instagramBioChallenge: { code: 'PP-123' },
            identityVerifiedAt: today,
            verifiedOnly: true,
            lastActiveAt: today,
            socialConnections: {
                instagram: {
                    providerUserId: 'ig-123',
                    handle: 'casey',
                    profileUrl: 'https://instagram.com/casey',
                    verifiedAt: today,
                },
            },
        }).save()
        await User.syncIndexes()

        const candidates = await User.aggregate(buildFeedPipeline(viewer, today))
        const { compatibleUsers } = formatFeedResponse(candidates)
        const shown = compatibleUsers['candidate@padpal.dev']

        expect(shown).toBeDefined()
        expect(shown.name).toBe('Casey')
        expect(shown.socialConnections.instagram.handle).toBe('casey')
        expect(shown.socialConnections.instagram).not.toHaveProperty('providerUserId')
        for (const key of PRIVATE_KEYS) {
            expect(shown).not.toHaveProperty(key)
        }
    })
})
