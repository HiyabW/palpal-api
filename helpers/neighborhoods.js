const {
    DEFAULT_BY_METRO,
    METRO_BOUNDS,
    NEIGHBORHOODS,
} = require('./neighborhoodCatalog')

const EARTH_RADIUS_MILES = 3958.7613
const METERS_PER_MILE = 1609.344
const PARTIAL_MAX_MILES = 8
// 10.5 keeps Manhattan Beach (10.4 miles from Santa Monica) on the feed.
const FEED_MAX_MILES = 10.5
const SNAP_MAX_MILES = 15

const PARTIAL_MAX_METERS = PARTIAL_MAX_MILES * METERS_PER_MILE
const FEED_MAX_METERS = FEED_MAX_MILES * METERS_PER_MILE

/** In-memory options served by REST / used by feed scoring. Synced from Mongo. */
let neighborhoodCache = NEIGHBORHOODS.map((neighborhood) => ({ ...neighborhood }))

class LocationError extends Error {
    constructor(message, status = 422) {
        super(message)
        this.status = status
    }
}

function normalizePlace(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9\s]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
}

function haversineMiles(lat1, lng1, lat2, lng2) {
    const toRad = (degrees) => (degrees * Math.PI) / 180
    const dLat = toRad(lat2 - lat1)
    const dLng = toRad(lng2 - lng1)
    const a = Math.sin(dLat / 2) ** 2
        + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
    return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(a)))
}

function publicNeighborhood(neighborhood) {
    return {
        id: neighborhood.id,
        name: neighborhood.name,
        metro: neighborhood.metro,
        city: neighborhood.city,
        lat: neighborhood.lat,
        lng: neighborhood.lng,
    }
}

function setNeighborhoodCache(docs) {
    neighborhoodCache = (docs || []).map((doc) => publicNeighborhood(doc))
    return neighborhoodCache
}

/**
 * Upsert the launch-metro catalog into Mongo and refresh the in-memory cache.
 * Safe to call on API boot, seed scripts, and GET /locations/neighborhoods.
 */
async function ensureNeighborhoodsSeeded({ force = false } = {}) {
    const Neighborhood = require('../models/neighborhoodModels')
    const count = await Neighborhood.countDocuments()
    if (count === 0 || force) {
        const ops = NEIGHBORHOODS.map((neighborhood) => ({
            updateOne: {
                filter: { id: neighborhood.id },
                update: {
                    $set: {
                        id: neighborhood.id,
                        name: neighborhood.name,
                        metro: neighborhood.metro,
                        city: neighborhood.city,
                        lat: neighborhood.lat,
                        lng: neighborhood.lng,
                    },
                },
                upsert: true,
            },
        }))
        if (ops.length) {
            await Neighborhood.bulkWrite(ops, { ordered: false })
        }
    }

    const docs = await Neighborhood.find().sort({ metro: 1, name: 1 }).lean()
    if (!docs.length) {
        return setNeighborhoodCache(NEIGHBORHOODS)
    }
    return setNeighborhoodCache(docs)
}

function listNeighborhoods() {
    return neighborhoodCache.map(publicNeighborhood)
}

function getNeighborhood(id) {
    const raw = String(id || '').trim().toLowerCase()
    if (!raw) return null
    return neighborhoodCache.find((neighborhood) => neighborhood.id === raw)
        || neighborhoodCache.find(
            (neighborhood) => normalizePlace(neighborhood.name) === normalizePlace(raw)
        )
        || null
}

function defaultNeighborhood(metro) {
    const id = DEFAULT_BY_METRO[metro]
    return id ? getNeighborhood(id) : null
}

function pointInMetro(lat, lng) {
    return Object.values(METRO_BOUNDS).some((box) => (
        lat >= box.south && lat <= box.north && lng >= box.west && lng <= box.east
    ))
}

function nearestNeighborhood(lat, lng) {
    let best = null
    for (const neighborhood of neighborhoodCache) {
        const miles = haversineMiles(lat, lng, neighborhood.lat, neighborhood.lng)
        if (!best || miles < best.miles) {
            best = { neighborhood, miles }
        }
    }
    return best
}

function matchCatalog(normalizedQuery) {
    const exact = neighborhoodCache.find(
        (neighborhood) => normalizePlace(neighborhood.name) === normalizedQuery
    )
    if (exact) return exact
    if (normalizedQuery.length < 4) return null
    const partials = neighborhoodCache.filter((neighborhood) => (
        normalizePlace(neighborhood.name).includes(normalizedQuery)
    ))
    return partials.length === 1 ? partials[0] : null
}

function userPoint(user) {
    const coordinates = user?.location?.coordinates
    if (!Array.isArray(coordinates) || coordinates.length < 2) return null
    const lng = Number(coordinates[0])
    const lat = Number(coordinates[1])
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
    return { lat, lng }
}

function locationFieldsFor(neighborhoodId) {
    const place = getNeighborhood(neighborhoodId)
    if (!place) {
        throw new LocationError('Choose a neighborhood in Los Angeles or New York', 400)
    }
    return {
        neighborhoodId: place.id,
        neighborhood: place.name,
        metro: place.metro,
        city: [place.city],
        location: {
            type: 'Point',
            coordinates: [place.lng, place.lat],
        },
    }
}

function locationPoints(currUser, candidate) {
    if (currUser?.neighborhoodId && currUser.neighborhoodId === candidate?.neighborhoodId) {
        return 5
    }
    const origin = userPoint(currUser)
    const target = userPoint(candidate)
    if (!origin || !target) return 0
    const miles = haversineMiles(origin.lat, origin.lng, target.lat, target.lng)
    if (miles > FEED_MAX_MILES) return 0
    if (miles <= PARTIAL_MAX_MILES) return 3
    return 1
}

function locationScoreExpression(neighborhoodId) {
    return {
        $switch: {
            branches: [
                {
                    case: {
                        $and: [
                            { $eq: ['$neighborhoodId', neighborhoodId || null] },
                            { $ne: [{ $ifNull: ['$neighborhoodId', null] }, null] },
                        ],
                    },
                    then: 5,
                },
                { case: { $lte: ['$distanceMeters', PARTIAL_MAX_METERS] }, then: 3 },
                { case: { $lte: ['$distanceMeters', FEED_MAX_METERS] }, then: 1 },
            ],
            default: 0,
        },
    }
}

async function nominatimSearch(query, fetchImpl) {
    const url = new URL('https://nominatim.openstreetmap.org/search')
    url.searchParams.set('q', query)
    url.searchParams.set('format', 'jsonv2')
    url.searchParams.set('limit', '5')
    url.searchParams.set('countrycodes', 'us')
    const response = await fetchImpl(url, {
        headers: {
            Accept: 'application/json',
            'User-Agent': 'PadPal/1.0 (neighborhood search)',
        },
    })
    if (!response.ok) return []
    const data = await response.json()
    return Array.isArray(data) ? data : []
}

function firstInMetro(results) {
    for (const result of results) {
        const lat = Number(result.lat)
        const lng = Number(result.lon)
        if (Number.isFinite(lat) && Number.isFinite(lng) && pointInMetro(lat, lng)) {
            return { lat, lng }
        }
    }
    return null
}

async function geocodeToMetroPoint(query, fetchImpl = global.fetch) {
    const raw = await nominatimSearch(query, fetchImpl)
    const direct = firstInMetro(raw)
    if (direct) return direct
    if (raw.length > 0) return null

    const suffixes = [', Los Angeles, California', ', New York, New York']
    for (const suffix of suffixes) {
        const results = await nominatimSearch(`${query}${suffix}`, fetchImpl)
        const point = firstInMetro(results)
        if (point) return point
    }
    return null
}

async function resolveNeighborhoodQuery(query, geocode = geocodeToMetroPoint) {
    const cleaned = normalizePlace(query)
    if (cleaned.length < 2) {
        throw new LocationError('Enter a neighborhood or area', 400)
    }

    const local = matchCatalog(cleaned)
    if (local) {
        return { neighborhood: publicNeighborhood(local), matchedBy: 'catalog' }
    }

    const point = await geocode(String(query || '').trim())
    if (!point) {
        throw new LocationError('PadPal is only available in Los Angeles and New York right now.')
    }

    const nearest = nearestNeighborhood(point.lat, point.lng)
    if (!nearest || nearest.miles > SNAP_MAX_MILES) {
        throw new LocationError('PadPal is only available in Los Angeles and New York right now.')
    }

    return {
        neighborhood: publicNeighborhood(nearest.neighborhood),
        matchedBy: 'nearest',
        miles: Number(nearest.miles.toFixed(2)),
    }
}

module.exports = {
    FEED_MAX_METERS,
    FEED_MAX_MILES,
    LocationError,
    PARTIAL_MAX_MILES,
    SNAP_MAX_MILES,
    defaultNeighborhood,
    ensureNeighborhoodsSeeded,
    geocodeToMetroPoint,
    getNeighborhood,
    haversineMiles,
    listNeighborhoods,
    locationFieldsFor,
    locationPoints,
    locationScoreExpression,
    nearestNeighborhood,
    resolveNeighborhoodQuery,
    setNeighborhoodCache,
    userPoint,
}
