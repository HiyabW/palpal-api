const {
    calendarMonthDelta,
    candidateInMoveInWindow,
    moveInMatchFilter,
    moveInScore,
    moveInWindow,
    normalizeFlexibility,
} = require('../helpers/moveIn')
const { computeScore } = require('../helpers/feedScoring')

describe('moveIn helpers (KAN-125)', () => {
    const preferred = new Date('2027-06-15T00:00:00.000Z')
    const today = new Date('2026-12-11T00:00:00.000Z')

    test('normalizeFlexibility clamps 0–12', () => {
        expect(normalizeFlexibility(undefined)).toBe(0)
        expect(normalizeFlexibility(-3)).toBe(0)
        expect(normalizeFlexibility(3.7)).toBe(4)
        expect(normalizeFlexibility(99)).toBe(12)
    })

    test('moveInWindow expands by ± months', () => {
        const window = moveInWindow(preferred, 2)
        expect(window.start.toISOString()).toBe('2027-04-15T00:00:00.000Z')
        expect(window.end.getUTCFullYear()).toBe(2027)
        expect(window.end.getUTCMonth()).toBe(7) // August
        expect(window.end.getUTCDate()).toBe(15)
    })

    test('flexibility 0 is exact calendar day only', () => {
        const viewer = { expectedMoveOut: preferred, moveInFlexibilityMonths: 0 }
        expect(
            candidateInMoveInWindow(viewer, new Date('2027-06-15T12:00:00.000Z'), today)
        ).toBe(true)
        expect(
            candidateInMoveInWindow(viewer, new Date('2027-06-16T00:00:00.000Z'), today)
        ).toBe(false)
        expect(moveInScore(viewer, new Date('2027-06-15T00:00:00.000Z'))).toBe(5)
        expect(moveInScore(viewer, new Date('2027-06-16T00:00:00.000Z'))).toBe(0)
    })

    test('dealbreaker hides candidates outside ± window', () => {
        const viewer = { expectedMoveOut: preferred, moveInFlexibilityMonths: 2 }
        expect(
            candidateInMoveInWindow(viewer, new Date('2027-08-01T00:00:00.000Z'), today)
        ).toBe(true)
        expect(
            candidateInMoveInWindow(viewer, new Date('2027-09-15T00:00:00.000Z'), today)
        ).toBe(false)
        expect(
            candidateInMoveInWindow(viewer, new Date('2025-01-01T00:00:00.000Z'), today)
        ).toBe(false)
    })

    test('score falls off with month distance inside the window', () => {
        const viewer = { expectedMoveOut: preferred, moveInFlexibilityMonths: 4 }
        expect(moveInScore(viewer, preferred)).toBe(5)
        expect(moveInScore(viewer, new Date('2027-07-15T00:00:00.000Z'))).toBe(4)
        expect(moveInScore(viewer, new Date('2027-10-15T00:00:00.000Z'))).toBe(1)
        expect(moveInScore(viewer, new Date('2027-11-15T00:00:00.000Z'))).toBe(0)
    })

    test('calendarMonthDelta is absolute month distance', () => {
        expect(
            calendarMonthDelta(
                new Date('2027-01-01T00:00:00.000Z'),
                new Date('2027-04-20T00:00:00.000Z')
            )
        ).toBe(3)
    })

    test('moveInMatchFilter intersects window with today', () => {
        const viewer = { expectedMoveOut: preferred, moveInFlexibilityMonths: 1 }
        const filter = moveInMatchFilter(viewer, today)
        expect(filter.expectedMoveOut.$gte).toEqual(new Date('2027-05-15T00:00:00.000Z'))
        expect(filter.expectedMoveOut.$lte.getUTCMonth()).toBe(6) // July
    })

    test('computeScore uses move-in proximity points', () => {
        const base = {
            budget: [{ min: 1000, max: 2000 }],
            agePreferences: [{ min: 18, max: 40 }],
            leaseType: ['Monthly'],
            cleanlinessPreferences: 'Clean',
            guestPreferences: 'Sometimes',
            petPreferences: 'Dogs',
            smokerPreferences: 'No',
            hobbies: [],
            expectedMoveOut: preferred,
            moveInFlexibilityMonths: 2,
        }
        const near = {
            ...base,
            age: new Date('2000-01-15'),
            expectedMoveOut: new Date('2027-06-15T00:00:00.000Z'),
        }
        const far = {
            ...base,
            age: new Date('2000-01-15'),
            expectedMoveOut: new Date('2027-08-15T00:00:00.000Z'),
        }
        expect(computeScore(base, near, today)).toBeGreaterThan(
            computeScore(base, far, today)
        )
    })
})
