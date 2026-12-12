/**
 * @fileoverview Neighborhoods PadPal launches in, with metro bounds and default picks.
 */

/**
 * Supported neighborhoods; coordinates are area centers. Sawtelle is intentionally absent so
 * a nearby search snaps to the closest entry.
 */
const NEIGHBORHOODS = [
    { id: 'santa-monica', name: 'Santa Monica', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0195, lng: -118.4912 },
    { id: 'venice', name: 'Venice', metro: 'los-angeles', city: 'Los Angeles', lat: 33.985, lng: -118.4695 },
    { id: 'marina-del-rey', name: 'Marina del Rey', metro: 'los-angeles', city: 'Los Angeles', lat: 33.9803, lng: -118.4517 },
    { id: 'playa-vista', name: 'Playa Vista', metro: 'los-angeles', city: 'Los Angeles', lat: 33.9754, lng: -118.4187 },
    { id: 'culver-city', name: 'Culver City', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0211, lng: -118.3965 },
    { id: 'mar-vista', name: 'Mar Vista', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0056, lng: -118.4306 },
    { id: 'westwood', name: 'Westwood', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0635, lng: -118.4456 },
    { id: 'brentwood', name: 'Brentwood', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0522, lng: -118.4742 },
    { id: 'pacific-palisades', name: 'Pacific Palisades', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0356, lng: -118.5156 },
    { id: 'malibu', name: 'Malibu', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0259, lng: -118.7798 },
    { id: 'beverly-hills', name: 'Beverly Hills', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0736, lng: -118.4004 },
    { id: 'west-hollywood', name: 'West Hollywood', metro: 'los-angeles', city: 'Los Angeles', lat: 34.09, lng: -118.3617 },
    { id: 'hollywood', name: 'Hollywood', metro: 'los-angeles', city: 'Los Angeles', lat: 34.098, lng: -118.3295 },
    { id: 'los-feliz', name: 'Los Feliz', metro: 'los-angeles', city: 'Los Angeles', lat: 34.1067, lng: -118.2874 },
    { id: 'silver-lake', name: 'Silver Lake', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0869, lng: -118.2702 },
    { id: 'echo-park', name: 'Echo Park', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0782, lng: -118.2606 },
    { id: 'downtown-los-angeles', name: 'Downtown', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0407, lng: -118.2468 },
    { id: 'koreatown', name: 'Koreatown', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0616, lng: -118.3012 },
    { id: 'mid-wilshire', name: 'Mid-Wilshire', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0622, lng: -118.3456 },
    { id: 'hancock-park', name: 'Hancock Park', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0762, lng: -118.3338 },
    { id: 'highland-park', name: 'Highland Park', metro: 'los-angeles', city: 'Los Angeles', lat: 34.1118, lng: -118.1898 },
    { id: 'eagle-rock', name: 'Eagle Rock', metro: 'los-angeles', city: 'Los Angeles', lat: 34.1392, lng: -118.2154 },
    { id: 'boyle-heights', name: 'Boyle Heights', metro: 'los-angeles', city: 'Los Angeles', lat: 34.0339, lng: -118.2058 },
    { id: 'inglewood', name: 'Inglewood', metro: 'los-angeles', city: 'Los Angeles', lat: 33.9617, lng: -118.3531 },
    { id: 'el-segundo', name: 'El Segundo', metro: 'los-angeles', city: 'Los Angeles', lat: 33.9192, lng: -118.4165 },
    { id: 'manhattan-beach', name: 'Manhattan Beach', metro: 'los-angeles', city: 'Los Angeles', lat: 33.8847, lng: -118.4109 },
    { id: 'hermosa-beach', name: 'Hermosa Beach', metro: 'los-angeles', city: 'Los Angeles', lat: 33.8622, lng: -118.3995 },
    { id: 'redondo-beach', name: 'Redondo Beach', metro: 'los-angeles', city: 'Los Angeles', lat: 33.8492, lng: -118.3884 },
    { id: 'torrance', name: 'Torrance', metro: 'los-angeles', city: 'Los Angeles', lat: 33.8358, lng: -118.3406 },
    { id: 'long-beach', name: 'Long Beach', metro: 'los-angeles', city: 'Los Angeles', lat: 33.7701, lng: -118.1937 },
    { id: 'pasadena', name: 'Pasadena', metro: 'los-angeles', city: 'Los Angeles', lat: 34.1478, lng: -118.1445 },
    { id: 'glendale', name: 'Glendale', metro: 'los-angeles', city: 'Los Angeles', lat: 34.1425, lng: -118.2551 },
    { id: 'burbank', name: 'Burbank', metro: 'los-angeles', city: 'Los Angeles', lat: 34.1808, lng: -118.309 },
    { id: 'north-hollywood', name: 'North Hollywood', metro: 'los-angeles', city: 'Los Angeles', lat: 34.187, lng: -118.3813 },
    { id: 'studio-city', name: 'Studio City', metro: 'los-angeles', city: 'Los Angeles', lat: 34.1396, lng: -118.3871 },
    { id: 'sherman-oaks', name: 'Sherman Oaks', metro: 'los-angeles', city: 'Los Angeles', lat: 34.1511, lng: -118.449 },
    { id: 'encino', name: 'Encino', metro: 'los-angeles', city: 'Los Angeles', lat: 34.1592, lng: -118.5011 },
    { id: 'woodland-hills', name: 'Woodland Hills', metro: 'los-angeles', city: 'Los Angeles', lat: 34.1683, lng: -118.6059 },
    { id: 'van-nuys', name: 'Van Nuys', metro: 'los-angeles', city: 'Los Angeles', lat: 34.1899, lng: -118.4514 },
    { id: 'northridge', name: 'Northridge', metro: 'los-angeles', city: 'Los Angeles', lat: 34.2283, lng: -118.5369 },
    { id: 'baldwin-hills', name: 'Baldwin Hills', metro: 'los-angeles', city: 'Los Angeles', lat: 34.014, lng: -118.3615 },
    { id: 'compton', name: 'Compton', metro: 'los-angeles', city: 'Los Angeles', lat: 33.8958, lng: -118.2201 },
    { id: 'westchester', name: 'Westchester', metro: 'los-angeles', city: 'Los Angeles', lat: 33.9617, lng: -118.4006 },
    { id: 'financial-district', name: 'Financial District', metro: 'new-york', city: 'New York', lat: 40.7075, lng: -74.0113 },
    { id: 'tribeca', name: 'Tribeca', metro: 'new-york', city: 'New York', lat: 40.7163, lng: -74.0086 },
    { id: 'soho', name: 'SoHo', metro: 'new-york', city: 'New York', lat: 40.7233, lng: -74.003 },
    { id: 'west-village', name: 'West Village', metro: 'new-york', city: 'New York', lat: 40.7358, lng: -74.0036 },
    { id: 'east-village', name: 'East Village', metro: 'new-york', city: 'New York', lat: 40.7265, lng: -73.9815 },
    { id: 'lower-east-side', name: 'Lower East Side', metro: 'new-york', city: 'New York', lat: 40.715, lng: -73.9843 },
    { id: 'chelsea', name: 'Chelsea', metro: 'new-york', city: 'New York', lat: 40.7465, lng: -74.0014 },
    { id: 'hells-kitchen', name: "Hell's Kitchen", metro: 'new-york', city: 'New York', lat: 40.7638, lng: -73.9918 },
    { id: 'midtown', name: 'Midtown', metro: 'new-york', city: 'New York', lat: 40.7549, lng: -73.984 },
    { id: 'murray-hill', name: 'Murray Hill', metro: 'new-york', city: 'New York', lat: 40.7479, lng: -73.9757 },
    { id: 'gramercy', name: 'Gramercy', metro: 'new-york', city: 'New York', lat: 40.7368, lng: -73.9845 },
    { id: 'upper-west-side', name: 'Upper West Side', metro: 'new-york', city: 'New York', lat: 40.787, lng: -73.9754 },
    { id: 'upper-east-side', name: 'Upper East Side', metro: 'new-york', city: 'New York', lat: 40.7736, lng: -73.9566 },
    { id: 'harlem', name: 'Harlem', metro: 'new-york', city: 'New York', lat: 40.8116, lng: -73.9465 },
    { id: 'washington-heights', name: 'Washington Heights', metro: 'new-york', city: 'New York', lat: 40.8417, lng: -73.9394 },
    { id: 'inwood', name: 'Inwood', metro: 'new-york', city: 'New York', lat: 40.8677, lng: -73.9212 },
    { id: 'williamsburg', name: 'Williamsburg', metro: 'new-york', city: 'New York', lat: 40.7081, lng: -73.9571 },
    { id: 'greenpoint', name: 'Greenpoint', metro: 'new-york', city: 'New York', lat: 40.7304, lng: -73.9515 },
    { id: 'bushwick', name: 'Bushwick', metro: 'new-york', city: 'New York', lat: 40.6944, lng: -73.9213 },
    { id: 'dumbo', name: 'DUMBO', metro: 'new-york', city: 'New York', lat: 40.7033, lng: -73.9881 },
    { id: 'brooklyn-heights', name: 'Brooklyn Heights', metro: 'new-york', city: 'New York', lat: 40.696, lng: -73.9936 },
    { id: 'park-slope', name: 'Park Slope', metro: 'new-york', city: 'New York', lat: 40.671, lng: -73.9778 },
    { id: 'prospect-heights', name: 'Prospect Heights', metro: 'new-york', city: 'New York', lat: 40.6774, lng: -73.9668 },
    { id: 'crown-heights', name: 'Crown Heights', metro: 'new-york', city: 'New York', lat: 40.6694, lng: -73.9422 },
    { id: 'bedford-stuyvesant', name: 'Bedford-Stuyvesant', metro: 'new-york', city: 'New York', lat: 40.6872, lng: -73.9418 },
    { id: 'fort-greene', name: 'Fort Greene', metro: 'new-york', city: 'New York', lat: 40.6921, lng: -73.9742 },
    { id: 'cobble-hill', name: 'Cobble Hill', metro: 'new-york', city: 'New York', lat: 40.6865, lng: -73.9962 },
    { id: 'carroll-gardens', name: 'Carroll Gardens', metro: 'new-york', city: 'New York', lat: 40.6795, lng: -73.9992 },
    { id: 'bay-ridge', name: 'Bay Ridge', metro: 'new-york', city: 'New York', lat: 40.6264, lng: -74.03 },
    { id: 'sunset-park', name: 'Sunset Park', metro: 'new-york', city: 'New York', lat: 40.6455, lng: -74.0124 },
    { id: 'astoria', name: 'Astoria', metro: 'new-york', city: 'New York', lat: 40.7644, lng: -73.9235 },
    { id: 'long-island-city', name: 'Long Island City', metro: 'new-york', city: 'New York', lat: 40.744, lng: -73.9485 },
    { id: 'jackson-heights', name: 'Jackson Heights', metro: 'new-york', city: 'New York', lat: 40.7557, lng: -73.8857 },
    { id: 'forest-hills', name: 'Forest Hills', metro: 'new-york', city: 'New York', lat: 40.7181, lng: -73.8448 },
    { id: 'flushing', name: 'Flushing', metro: 'new-york', city: 'New York', lat: 40.7675, lng: -73.8331 },
    { id: 'ridgewood', name: 'Ridgewood', metro: 'new-york', city: 'New York', lat: 40.7043, lng: -73.9018 },
    { id: 'mott-haven', name: 'Mott Haven', metro: 'new-york', city: 'New York', lat: 40.809, lng: -73.9229 },
    { id: 'riverdale', name: 'Riverdale', metro: 'new-york', city: 'New York', lat: 40.8994, lng: -73.9068 },
    { id: 'st-george', name: 'St. George', metro: 'new-york', city: 'New York', lat: 40.6437, lng: -74.0736 },
]

/**
 * Bounding boxes for supported metros, used to reject out-of-range lookups.
 */
const METRO_BOUNDS = {
    'los-angeles': { south: 33.65, north: 34.45, west: -118.95, east: -117.6 },
    'new-york': { south: 40.48, north: 40.95, west: -74.3, east: -73.68 },
}

/**
 * Neighborhood preselected for each metro.
 */
const DEFAULT_BY_METRO = {
    'los-angeles': 'santa-monica',
    'new-york': 'williamsburg',
}

module.exports = {
    DEFAULT_BY_METRO,
    METRO_BOUNDS,
    NEIGHBORHOODS,
}
