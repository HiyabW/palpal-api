/**
 * @fileoverview Street address normalization for duplicate-listing checks.
 */

const STREET_ABBREVIATIONS = {
    avenue: 'ave',
    av: 'ave',
    boulevard: 'blvd',
    circle: 'cir',
    court: 'ct',
    drive: 'dr',
    lane: 'ln',
    place: 'pl',
    road: 'rd',
    street: 'st',
    terrace: 'ter',
    apartment: 'apt',
    suite: 'ste',
    unit: 'unit',
}

/**
 * Lowercases an address, strips punctuation and abbreviates street words (e.g. "Avenue" to "ave").
 * @param raw - Address as entered.
 * @returns The normalized address, or an empty string.
 */
function normalizeAddress(raw) {
    if (raw == null || raw === '') return ''

    let normalized = String(raw)
        .toLowerCase()
        .trim()
        .replace(/[.,#]/g, ' ')
        .replace(/\s+/g, ' ')

    normalized = normalized
        .split(' ')
        .map((token) => STREET_ABBREVIATIONS[token] || token)
        .join(' ')

    return normalized.trim()
}

module.exports = {
    normalizeAddress,
}
