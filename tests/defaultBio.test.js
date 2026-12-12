const { BIO_TEMPLATES, generateDefaultBio } = require('../helpers/defaultBio')

const now = new Date('2026-12-12T00:00:00Z')

const fullUser = {
    neighborhood: 'Santa Monica',
    city: ['Los Angeles'],
    expectedMoveOut: '2027-06-01T00:00:00.000Z',
    cleanlinessPreferences: 'Very Important',
    petPreferences: 'Yes',
    smokerPreferences: 'No',
    guestPreferences: 'Sometimes',
    hobbies: ['Cooking', 'Hiking'],
}

describe('KAN-164 default bio', () => {
    test.each(BIO_TEMPLATES.map((_, index) => index))(
        'template %i uses the onboarding data',
        (templateIndex) => {
            const bio = generateDefaultBio(fullUser, { now, templateIndex })
            expect(bio).toContain('Santa Monica')
            expect(bio).toContain('June')
            expect(bio).toContain('cooking and hiking')
            expect(bio).not.toMatch(/undefined|null|\s{2}|\s[.,!]/)
        }
    )

    test.each(BIO_TEMPLATES.map((_, index) => index))(
        'template %i reads naturally with no data',
        (templateIndex) => {
            const bio = generateDefaultBio({}, { now, templateIndex })
            expect(bio.length).toBeGreaterThan(20)
            expect(bio).not.toMatch(/undefined|null|\s{2}|\s[.,!]|\bin\s*\.|\bby\s*\./)
            expect(bio).toMatch(/[.!]$/)
        }
    )

    test('falls back to the first city name when there is no neighborhood', () => {
        const bio = generateDefaultBio(
            { city: ['Los Angeles, California'] },
            { now, templateIndex: 0 }
        )
        expect(bio).toContain('in Los Angeles.')
    })

    test('adds the year for move dates far away and skips past dates', () => {
        expect(
            generateDefaultBio({ expectedMoveOut: '2028-03-01' }, { now, templateIndex: 0 })
        ).toContain('March 2028')
        expect(
            generateDefaultBio({ expectedMoveOut: '2025-03-01' }, { now, templateIndex: 0 })
        ).not.toContain('March')
    })

    test('picks a template at random', () => {
        const first = generateDefaultBio(fullUser, { now, random: () => 0 })
        const last = generateDefaultBio(fullUser, { now, random: () => 0.999 })
        expect(first).toBe(generateDefaultBio(fullUser, { now, templateIndex: 0 }))
        expect(last).toBe(
            generateDefaultBio(fullUser, { now, templateIndex: BIO_TEMPLATES.length - 1 })
        )
    })
})
