/**
 * @fileoverview Neighborhood lookup, geocoding and location scoring for Los Angeles and New York.
 */

const {
    DEFAULT_BY_METRO,
    METRO_BOUNDS,
    NEIGHBORHOODS,
} = require('./neighborhoodCatalog')

const EARTH_RADIUS_MILES = 3958.7613
const METERS_PER_MILE = 1609.344
const PARTIAL_MAX_MILES = 8
/** 10.5 keeps Manhattan Beach (10.4 miles from Santa Monica) on the feed. */
const FEED_MAX_MILES = 10.5
const SNAP_MAX_MILES = 15
const METRO_QUERY_SUFFIXES = [', Los Angeles, California', ', New York, New York']
const OUT_OF_RANGE_MESSAGE = 'PadPal is only available in Los Angeles and New York right now.'

const PARTIAL_MAX_METERS = PARTIAL_MAX_MILES * METERS_PER_MILE
const FEED_MAX_METERS = FEED_MAX_MILES * METERS_PER_MILE

/** In-memory neighborhoods served by REST and used by feed scoring; synced from Mongo. */
let neighborhoodCache = NEIGHBORHOODS.map((neighborhood) => ({ ...neighborhood }))

/**
 * Location error carrying an HTTP status.
 */
class LocationError extends Error {
    /**
     * Creates a location error.
     * @param message - User-facing message.
     * @param status - HTTP status, 422 by default.
     */
    constructor(message, status = 422) {
        super(message)
        this.status = status
    }
}

/**
 * Normalizes a place name for matching: lowercase, `&` as "and", punctuation and extra spaces removed.
 * @param value - Place name.
 * @returns The normalized name.
 */
function normalizePlace(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9\s]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
}

/**
 * Great-circle distance between two coordinates.
 * @param lat1 - First latitude in degrees.
 * @param lng1 - First longitude in degrees.
 * @param lat2 - Second latitude in degrees.
 * @param lng2 - Second longitude in degrees.
 * @returns Distance in miles.
 */
function haversineMiles(lat1, lng1, lat2, lng2) {
    /**
     * Converts degrees to radians.
     * @param degrees - Angle in degrees.
     * @returns Angle in radians.
     */
    const toRad = (degrees) => (degrees * Math.PI) / 180
    const dLat = toRad(lat2 - lat1)
    const dLng = toRad(lng2 - lng1)
    const a = Math.sin(dLat / 2) ** 2
        + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
    return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(a)))
}

/**
 * Picks a neighborhood's public fields.
 * @param neighborhood - Neighborhood document or catalog entry.
 * @returns Id, name, metro, city and coordinates.
 */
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

/**
 * Replaces the in-memory neighborhoods.
 * @param docs - Neighborhood documents.
 * @returns The new cache.
 */
function setNeighborhoodCache(docs) {
    neighborhoodCache = (docs || []).map((doc) => publicNeighborhood(doc))
    return neighborhoodCache
}

/**
 * Upserts the launch catalog into Mongo (when empty or forced) and refreshes the in-memory
 * cache. Safe to call on boot, from seed scripts and from GET /locations/neighborhoods.
 * @param options - Seed options.
 * @param options.force - Upsert even when neighborhoods already exist.
 * @returns The refreshed cache.
 */
async function ensureNeighborhoodsSeeded({ force = false } = {}) {
    const Neighborhood = require('../models/neighborhoodModels')
    const count = await Neighborhood.countDocuments()
    if (count === 0 || force) {
        const ops = NEIGHBORHOODS.map((neighborhood) => ({
            updateOne: {
                filter: { id: neighborhood.id },
                update: { $set: publicNeighborhood(neighborhood) },
                upsert: true,
            },
        }))
        if (ops.length) {
            await Neighborhood.bulkWrite(ops, { ordered: false })
        }
    }

    const docs = await Neighborhood.find().sort({ metro: 1, name: 1 }).lean()
    return setNeighborhoodCache(docs.length ? docs : NEIGHBORHOODS)
}

/**
 * All supported neighborhoods.
 * @returns Public neighborhood objects.
 */
function listNeighborhoods() {
    return neighborhoodCache.map(publicNeighborhood)
}

/**
 * Finds a neighborhood by id or exact (normalized) name.
 * @param id - Neighborhood id or name.
 * @returns The neighborhood, or null.
 */
function getNeighborhood(id) {
    const raw = String(id || '').trim().toLowerCase()
    if (!raw) return null
    return neighborhoodCache.find((neighborhood) => neighborhood.id === raw)
        || neighborhoodCache.find(
            (neighborhood) => normalizePlace(neighborhood.name) === normalizePlace(raw)
        )
        || null
}

/**
 * The preselected neighborhood for a metro.
 * @param metro - Metro id.
 * @returns The neighborhood, or null.
 */
function defaultNeighborhood(metro) {
    const id = DEFAULT_BY_METRO[metro]
    return id ? getNeighborhood(id) : null
}

/**
 * Whether a coordinate lies inside a supported metro's bounding box.
 * @param lat - Latitude.
 * @param lng - Longitude.
 * @returns True inside Los Angeles or New York.
 */
function pointInMetro(lat, lng) {
    return Object.values(METRO_BOUNDS).some((box) => (
        lat >= box.south && lat <= box.north && lng >= box.west && lng <= box.east
    ))
}

/**
 * Finds the neighborhood closest to a point.
 * @param lat - Latitude.
 * @param lng - Longitude.
 * @returns The nearest neighborhood and its distance in miles, or null.
 */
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

/**
 * Matches a query against neighborhood names: exact, or a unique partial match of four or more characters.
 * @param normalizedQuery - Query from {@link normalizePlace}.
 * @returns The neighborhood, or null.
 */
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

/**
 * Reads a user's stored GeoJSON location.
 * @param user - User document or plain object.
 * @returns The coordinate, or null.
 */
function userPoint(user) {
    const coordinates = user?.location?.coordinates
    if (!Array.isArray(coordinates) || coordinates.length < 2) return null
    const lng = Number(coordinates[0])
    const lat = Number(coordinates[1])
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
    return { lat, lng }
}

/**
 * User fields to store for a chosen neighborhood.
 * @param neighborhoodId - Neighborhood id or name.
 * @returns Neighborhood, metro, city and GeoJSON location fields.
 * @throws {LocationError} 400 for unknown neighborhoods.
 */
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

/**
 * Location score in JS: 5 for the same neighborhood, 3 within 8 miles, 1 within the feed radius.
 * @param currUser - Viewing user.
 * @param candidate - Candidate user.
 * @returns The points.
 */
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

/**
 * Mongo twin of {@link locationPoints}, using `$geoNear`'s `distanceMeters`.
 * @param neighborhoodId - Viewer's neighborhood id.
 * @returns The `$switch` expression.
 */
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

/**
 * Searches OpenStreetMap Nominatim for US places.
 * @param query - Free-text place.
 * @param fetchImpl - Fetch implementation.
 * @returns Up to five results, or an empty list on failure.
 */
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

/**
 * Picks the first result inside a supported metro.
 * @param results - Nominatim results.
 * @returns Its coordinate, or null.
 */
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

/**
 * Geocodes a query to a point in a supported metro, retrying with each metro appended when the
 * plain query finds nothing.
 * @param query - Free-text place.
 * @param fetchImpl - Fetch implementation.
 * @returns The coordinate, or null when it is outside coverage.
 */
async function geocodeToMetroPoint(query, fetchImpl = global.fetch) {
    const raw = await nominatimSearch(query, fetchImpl)
    const direct = firstInMetro(raw)
    if (direct) return direct
    if (raw.length > 0) return null

    for (const suffix of METRO_QUERY_SUFFIXES) {
        const results = await nominatimSearch(`${query}${suffix}`, fetchImpl)
        const point = firstInMetro(results)
        if (point) return point
    }
    return null
}

/**
 * Resolves free text to a supported neighborhood: by name first, then by geocoding and snapping
 * to the nearest neighborhood within range.
 * @param query - Free-text place.
 * @param geocode - Geocoder, replaceable in tests.
 * @returns The neighborhood, how it matched, and the distance when snapped.
 * @throws {LocationError} 400 for short queries, 422 outside coverage.
 */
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
        throw new LocationError(OUT_OF_RANGE_MESSAGE)
    }

    const nearest = nearestNeighborhood(point.lat, point.lng)
    if (!nearest || nearest.miles > SNAP_MAX_MILES) {
        throw new LocationError(OUT_OF_RANGE_MESSAGE)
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
