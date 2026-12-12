/**
 * @fileoverview Move-in date matching with ± months of flexibility (KAN-125). Matching is
 * one-sided: the viewer's window against the candidate's preferred date.
 */

/**
 * Parses a date value.
 * @param value - Date, string or timestamp.
 * @returns The date, or null when missing or invalid.
 */
function toDate(value) {
    if (!value) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isFinite(date.getTime()) ? date : null
}

/**
 * Truncates a date to midnight UTC.
 * @param date - Date.
 * @returns A new date at 00:00 UTC.
 */
function startOfUtcDay(date) {
    return new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
    )
}

/**
 * Absolute difference in calendar months between two dates.
 * @param dateA - First date.
 * @param dateB - Second date.
 * @returns The month difference, or Infinity when either date is invalid.
 */
function calendarMonthDelta(dateA, dateB) {
    const a = toDate(dateA)
    const b = toDate(dateB)
    if (!a || !b) return Infinity
    return Math.abs(
        (a.getUTCFullYear() - b.getUTCFullYear()) * 12 +
            (a.getUTCMonth() - b.getUTCMonth())
    )
}

/**
 * Whether two dates fall on the same UTC day.
 * @param dateA - First date.
 * @param dateB - Second date.
 * @returns True for the same day.
 */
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

/**
 * Clamps a flexibility value to whole months from 0 to 12.
 * @param raw - Raw value.
 * @returns The months of flexibility.
 */
function normalizeFlexibility(raw) {
    const n = Number(raw)
    if (!Number.isFinite(n)) return 0
    return Math.min(12, Math.max(0, Math.round(n)))
}

/**
 * Builds the inclusive UTC window around a preferred move-in date; zero flexibility means
 * that calendar day only.
 * @param preferredDate - Preferred move-in date.
 * @param flexibilityMonths - Months of flexibility either side (0-12).
 * @returns The window start, end and normalized flexibility, or null for an invalid date.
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
 * Hard filter: the candidate's date must fall inside the viewer's window and not be in the past.
 * @param viewer - Viewing user with `expectedMoveOut` and `moveInFlexibilityMonths`.
 * @param candidateDate - Candidate's preferred move-in date.
 * @param today - Reference date.
 * @returns True when the candidate passes.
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
 * Soft score from 0 to 5: 5 for the exact preferred day, falling toward 1 at the window edge
 * and 0 outside it. Callers should hard-filter first.
 * @param viewer - Viewing user.
 * @param candidateDate - Candidate's preferred move-in date.
 * @returns The score.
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
 * Mongo `$match` bounds for the viewer's window intersected with future dates. Users without
 * a date keep the legacy "any future date" filter.
 * @param viewer - Viewing user.
 * @param today - Reference date.
 * @returns A filter on `expectedMoveOut`.
 */
function moveInMatchFilter(viewer, today = new Date()) {
    const preferred = toDate(viewer?.expectedMoveOut)
    if (!preferred) {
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
