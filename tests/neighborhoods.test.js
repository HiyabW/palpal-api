const {
    getNeighborhood,
    haversineMiles,
    listNeighborhoods,
    locationPoints,
    nearestNeighborhood,
    resolveNeighborhoodQuery,
} = require('../helpers/neighborhoods')

function placed(neighborhoodId) {
    const place = getNeighborhood(neighborhoodId)
    return {
        neighborhoodId: place.id,
        location: { type: 'Point', coordinates: [place.lng, place.lat] },
    }
}

describe('neighborhood distance', () => {
    const santaMonica = getNeighborhood('santa-monica')

    test('catalog covers Los Angeles and New York and omits Sawtelle', () => {
        const metros = new Set(listNeighborhoods().map((neighborhood) => neighborhood.metro))
        expect(metros.has('los-angeles')).toBe(true)
        expect(metros.has('new-york')).toBe(true)
        expect(listNeighborhoods().some((neighborhood) => neighborhood.name === 'Sawtelle')).toBe(false)
    })

    test('scores same neighborhood highest, nearby next, and drops anyone past the cap', () => {
        const viewer = placed('santa-monica')
        expect(locationPoints(viewer, placed('santa-monica'))).toBe(5)
        expect(locationPoints(viewer, placed('venice'))).toBe(3)
        expect(locationPoints(viewer, placed('manhattan-beach'))).toBe(1)
        expect(locationPoints(viewer, placed('pasadena'))).toBe(0)
        expect(locationPoints(viewer, placed('williamsburg'))).toBe(0)

        const venice = getNeighborhood('venice')
        const manhattanBeach = getNeighborhood('manhattan-beach')
        const pasadena = getNeighborhood('pasadena')
        expect(haversineMiles(santaMonica.lat, santaMonica.lng, venice.lat, venice.lng)).toBeLessThanOrEqual(8)
        expect(haversineMiles(santaMonica.lat, santaMonica.lng, manhattanBeach.lat, manhattanBeach.lng)).toBeGreaterThan(8)
        expect(haversineMiles(santaMonica.lat, santaMonica.lng, manhattanBeach.lat, manhattanBeach.lng)).toBeLessThanOrEqual(10.5)
        expect(haversineMiles(santaMonica.lat, santaMonica.lng, pasadena.lat, pasadena.lng)).toBeGreaterThan(10.5)
    })

    test('Sawtelle snaps to the nearest Los Angeles neighborhood', async () => {
        const nearest = nearestNeighborhood(34.0394, -118.4456)
        expect(nearest.neighborhood.id).toBe('westwood')
        expect(nearest.neighborhood.metro).toBe('los-angeles')
        expect(nearest.miles).toBeLessThan(5)

        const resolved = await resolveNeighborhoodQuery('Sawtelle', async () => ({
            lat: 34.0394,
            lng: -118.4456,
        }))
        expect(resolved.matchedBy).toBe('nearest')
        expect(resolved.neighborhood.id).toBe('westwood')
    })

    test('Santa Monica resolves from the catalog without geocoding', async () => {
        const geocode = jest.fn()
        const resolved = await resolveNeighborhoodQuery('santa monica', geocode)
        expect(geocode).not.toHaveBeenCalled()
        expect(resolved.neighborhood.id).toBe('santa-monica')
        expect(resolved.matchedBy).toBe('catalog')
    })

    test('a place outside Los Angeles and New York is rejected', async () => {
        await expect(resolveNeighborhoodQuery('Chicago', async () => null)).rejects.toThrow(
            /Los Angeles and New York/
        )
    })
})
