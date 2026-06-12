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
