const User = require('../models/userModels')
const { ageMatchFilter, buildFeedPipeline, getAge } = require('../helpers/feedScoring')
const { locationFieldsFor } = require('../helpers/neighborhoods')
const { clearDb, startTestDb, stopTestDb } = require('./helpers')

const today = new Date(2026, 11, 10, 15, 0, 0)
const moveIn = new Date('2030-06-01T00:00:00.000Z')

function birthdayForAge(age) {
    return new Date(today.getFullYear() - age, today.getMonth(), today.getDate())
}

describe('age feed filter', () => {
    test('the birthday window matches getAge for every day in range', () => {
        const filter = ageMatchFilter({ agePreferences: [{ min: 18, max: 22 }] }, today)
        const cursor = new Date(2000, 0, 1)
        const end = new Date(2012, 0, 1)

        while (cursor <= end) {
            const birthday = new Date(cursor)
            const age = getAge(today, birthday)
            const inside = birthday >= filter.age.$gte && birthday <= filter.age.$lte
            expect({ day: birthday.toDateString(), age, inside }).toEqual({
                day: birthday.toDateString(),
                age,
                inside: age >= 18 && age <= 22,
            })
            cursor.setDate(cursor.getDate() + 1)
        }
    })

    test('a missing age range does not add a birthday cut', () => {
        expect(ageMatchFilter({}, today)).toEqual({})
        expect(ageMatchFilter({ agePreferences: [{ min: 22, max: 18 }] }, today)).toEqual({})
    })
})

describe('age feed filter in the candidate query', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('18-22 drops a 24-year-old and keeps people on the edges', async () => {
        const viewer = new User({
            email: 'viewer@padpal.dev',
            password: 'testpass',
            gender: 'Woman',
            genderPreferences: ['Women'],
            age: birthdayForAge(21),
            agePreferences: [{ min: 18, max: 22 }],
            budget: [{ min: 1000, max: 2000 }],
            expectedMoveOut: moveIn,
            hobbies: ['Cooking'],
            leaseType: ['Monthly'],
            ...locationFieldsFor('santa-monica'),
        })
        await viewer.save()

        const ages = [17, 18, 22, 23, 24]
        for (const age of ages) {
            await new User({
                email: `age-${age}@padpal.dev`,
                password: 'testpass',
                gender: 'Woman',
                genderPreferences: ['Women'],
                age: birthdayForAge(age),
                agePreferences: [{ min: 18, max: 40 }],
                budget: [{ min: 1000, max: 2000 }],
                expectedMoveOut: moveIn,
                hobbies: ['Cooking'],
                leaseType: ['Monthly'],
                ...locationFieldsFor('venice'),
            }).save()
        }
        await User.syncIndexes()

        const candidates = await User.aggregate(buildFeedPipeline(viewer, today))
        const emails = candidates.map((candidate) => candidate.email).sort()
        expect(emails).toEqual(['age-18@padpal.dev', 'age-22@padpal.dev'])
        for (const candidate of candidates) {
            const age = getAge(today, candidate.age)
            expect(age).toBeGreaterThanOrEqual(18)
            expect(age).toBeLessThanOrEqual(22)
        }
    })
})
