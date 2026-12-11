/**
 * Move-in date + ± months flexibility (KAN-125).
 * One-sided: viewer window vs candidate preferred date.
 */

function toDate(value) {
    if (!value) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isFinite(date.getTime()) ? date : null
}

function startOfUtcDay(date) {
    return new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
    )
}

function calendarMonthDelta(dateA, dateB) {
    const a = toDate(dateA)
    const b = toDate(dateB)
    if (!a || !b) return Infinity
    return Math.abs(
        (a.getUTCFullYear() - b.getUTCFullYear()) * 12 +
            (a.getUTCMonth() - b.getUTCMonth())
    )
}

function isSameCalendarDay(dateA, dateB) {
    const a = toDate(dateA)
    const b = toDate(dateB)
    if (!a || !b) return false
    return (
        a.getUTCFullYear() === b.getUTCFullYear() &&
        a.getUTCMonth() === b.getUTCMonth() &&
        a.getUTCDate() === b.getUTCDate()
    )
}

function normalizeFlexibility(raw) {
    const n = Number(raw)
    if (!Number.isFinite(n)) return 0
    return Math.min(12, Math.max(0, Math.round(n)))
}

/**
 * Inclusive UTC window around preferred move-in date.
 * flexibilityMonths = 0 → that calendar day only.
 */
function moveInWindow(preferredDate, flexibilityMonths) {
    const center = toDate(preferredDate)
    if (!center) return null
    const flex = normalizeFlexibility(flexibilityMonths)
    const start = startOfUtcDay(center)
    start.setUTCMonth(start.getUTCMonth() - flex)
    const end = startOfUtcDay(center)
    end.setUTCMonth(end.getUTCMonth() + flex)
    end.setUTCHours(23, 59, 59, 999)
    return { start, end, flex }
}

/**
 * Hard filter: candidate preferred date must fall inside viewer's ± window,
 * and not be in the past relative to `today`.
 */
function candidateInMoveInWindow(viewer, candidateDate, today = new Date()) {
    const preferred = toDate(viewer?.expectedMoveOut)
    if (!preferred) return false
    const window = moveInWindow(preferred, viewer?.moveInFlexibilityMonths)
    if (!window) return false
    const candidate = toDate(candidateDate)
    if (!candidate) return false
    const dayStart = startOfUtcDay(today)
    if (candidate < dayStart) return false
    if (candidate < window.start || candidate > window.end) return false
    if (window.flex === 0) {
        return isSameCalendarDay(preferred, candidate)
    }
    return calendarMonthDelta(preferred, candidate) <= window.flex
}

/**
 * Soft score 0–5. Exact preferred day = 5; falls off toward window edge.
 * Callers should hard-filter first; returns 0 when outside window.
 */
function moveInScore(viewer, candidateDate) {
    const preferred = toDate(viewer?.expectedMoveOut)
    const candidate = toDate(candidateDate)
    if (!preferred || !candidate) return 0
    if (!candidateInMoveInWindow(viewer, candidate)) return 0

    const flex = normalizeFlexibility(viewer?.moveInFlexibilityMonths)
    if (flex === 0 || isSameCalendarDay(preferred, candidate)) {
        return 5
    }

    const delta = calendarMonthDelta(preferred, candidate)
    if (delta > flex) return 0
    // At the edge keep 1 so in-window candidates still rank above no-date noise.
    return Math.max(1, Math.round((5 * (flex - delta)) / flex))
}

/**
 * Mongo match bounds for the viewer's window ∩ future dates.
 */
function moveInMatchFilter(viewer, today = new Date()) {
    const preferred = toDate(viewer?.expectedMoveOut)
    if (!preferred) {
        // Legacy users without a date: keep previous “must have a future date” gate.
        return { expectedMoveOut: { $gt: today } }
    }
    const window = moveInWindow(preferred, viewer?.moveInFlexibilityMonths)
    if (!window) {
        return { expectedMoveOut: { $gt: today } }
    }
    const dayStart = startOfUtcDay(today)
    const lower = window.start > dayStart ? window.start : dayStart
    return {
        expectedMoveOut: {
            $gte: lower,
            $lte: window.end,
        },
    }
}

module.exports = {
    calendarMonthDelta,
    candidateInMoveInWindow,
    isSameCalendarDay,
    moveInMatchFilter,
    moveInScore,
    moveInWindow,
    normalizeFlexibility,
}
