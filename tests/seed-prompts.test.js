const {
  REQUIRED_SIGNUP_PROMPT,
  SEED_USER_COUNT,
  SEED_PINTEREST_BOARD_URLS,
  seedProfiles,
  buildSeedPrompts,
  buildSeedSocials,
  seedIsVerified,
  seedPhotoCount,
  seedMoveInDate,
  seedMoveInFlexibility,
  pickSeedNeighborhoodId,
  selectSeedEmailsForPinterest,
  selectSeedEmailsThatLikeHeyab,
  pickSeedPinterestBoardUrl,
} = require('../scripts/seed-data')
const { listNeighborhoods } = require('../helpers/neighborhoods')

describe('seed prompts + verification', () => {
  test('seeds exactly 100 profiles', () => {
    expect(SEED_USER_COUNT).toBe(100)
    expect(seedProfiles).toHaveLength(100)
    const emails = new Set(seedProfiles.map((profile) => profile.email))
    expect(emails.size).toBe(100)
  })

  test('every seed profile has the required signup fun prompt', () => {
    expect(seedProfiles.length).toBeGreaterThan(0)

    for (const profile of seedProfiles) {
      expect(Array.isArray(profile.prompts)).toBe(true)
      expect(profile.prompts.length).toBeGreaterThanOrEqual(1)
      expect(profile.prompts[0]).toMatchObject({
        emoji: REQUIRED_SIGNUP_PROMPT.emoji,
        prompt: REQUIRED_SIGNUP_PROMPT.prompt,
      })
      expect(profile.prompts[0].answer.length).toBeGreaterThan(0)
    }
  })

  test('buildSeedPrompts is deterministic and always includes required prompt', () => {
    const email = 'seed.gina@padpal.dev'
    expect(buildSeedPrompts(email)).toEqual(buildSeedPrompts(email))
    expect(buildSeedPrompts(email)[0].prompt).toBe(REQUIRED_SIGNUP_PROMPT.prompt)
  })

  test('prompt answers vary between 1 and 3 across seed users', () => {
    const counts = new Set(seedProfiles.map((profile) => profile.prompts.length))
    expect(counts.has(1)).toBe(true)
    expect(counts.has(2)).toBe(true)
    expect(counts.has(3)).toBe(true)
    for (const profile of seedProfiles) {
      expect(profile.prompts.length).toBeGreaterThanOrEqual(1)
      expect(profile.prompts.length).toBeLessThanOrEqual(3)
      const ids = profile.prompts.map((entry) => entry.id)
      expect(new Set(ids).size).toBe(ids.length)
    }
  })

  test('photo counts are only 1 or 3, with both present', () => {
    const counts = seedProfiles.map((profile) => profile.images.length)
    expect(counts.every((count) => count === 1 || count === 3)).toBe(true)
    expect(counts.includes(1)).toBe(true)
    expect(counts.includes(3)).toBe(true)
    expect(seedPhotoCount('seed.gina@padpal.dev')).toBe(
      seedPhotoCount('seed.gina@padpal.dev')
    )
  })

  test('seed locations are real neighborhood options, not a generic Los Angeles city string', () => {
    const neighborhoods = listNeighborhoods()
    expect(neighborhoods.length).toBeGreaterThan(20)

    const cities = new Set()
    const ids = new Set()
    for (const profile of seedProfiles) {
      expect(profile.city).not.toEqual(['Los Angeles, California'])
      expect(profile.neighborhoodId).toBeTruthy()
      expect(profile.neighborhood).toBeTruthy()
      expect(profile.metro).toMatch(/^(los-angeles|new-york)$/)
      expect(Array.isArray(profile.city)).toBe(true)
      expect(['Los Angeles', 'New York']).toContain(profile.city[0])
      expect(pickSeedNeighborhoodId(profile.email)).toBe(profile.neighborhoodId)
      cities.add(profile.city[0])
      ids.add(profile.neighborhoodId)
    }
    expect(cities.has('Los Angeles')).toBe(true)
    expect(cities.has('New York')).toBe(true)
    expect(ids.size).toBeGreaterThan(10)
  })

  test('move-in dates span 2027 with mixed flexibility', () => {
    const months = new Set()
    const flexValues = new Set()
    for (const profile of seedProfiles) {
      expect(profile.expectedMoveOut.getUTCFullYear()).toBe(2027)
      months.add(profile.expectedMoveOut.getUTCMonth())
      expect(profile.moveInFlexibilityMonths).toBeGreaterThanOrEqual(0)
      expect(profile.moveInFlexibilityMonths).toBeLessThanOrEqual(6)
      flexValues.add(profile.moveInFlexibilityMonths)
      expect(seedMoveInDate(profile.email)).toEqual(profile.expectedMoveOut)
      expect(seedMoveInFlexibility(profile.email)).toBe(
        profile.moveInFlexibilityMonths
      )
    }
    expect(months.size).toBeGreaterThanOrEqual(10)
    expect(flexValues.has(0)).toBe(true)
    expect(flexValues.size).toBeGreaterThan(1)
  })

  test('isVerified defaults randomly across seed users (boolean, mixed)', () => {
    const flags = seedProfiles.map((profile) => profile.isVerified)
    expect(flags.every((value) => typeof value === 'boolean')).toBe(true)
    expect(flags.includes(true)).toBe(true)
    expect(flags.includes(false)).toBe(true)
    expect(seedIsVerified('seed.gina@padpal.dev')).toBe(
      seedIsVerified('seed.gina@padpal.dev')
    )
  })

  test('every seed profile has Instagram + TikTok links (deterministic)', () => {
    for (const profile of seedProfiles) {
      expect(profile.instagram).toMatch(/^https:\/\/instagram\.com\//)
      expect(profile.tiktok).toMatch(/^https:\/\/www\.tiktok\.com\/@/)
    }
    expect(buildSeedSocials('seed.gina@padpal.dev')).toEqual(
      buildSeedSocials('seed.gina@padpal.dev')
    )
    expect(buildSeedSocials('seed.gina@padpal.dev').instagram).toContain('gina')
    expect(buildSeedSocials('seed.gina@padpal.dev').tiktok).toContain('gina')
  })

  test('twitter presence is mixed across seed users', () => {
    const withTwitter = seedProfiles.filter((profile) => profile.twitter)
    const withoutTwitter = seedProfiles.filter((profile) => !profile.twitter)
    expect(withTwitter.length).toBeGreaterThan(0)
    expect(withoutTwitter.length).toBeGreaterThan(0)
  })

  test('~80% of seed users get a deterministic Pinterest board from the pool', () => {
    const emails = seedProfiles.map((profile) => profile.email)
    const selected = selectSeedEmailsForPinterest(emails)
    expect(selected.size).toBe(Math.round(emails.length * 0.8))
    expect(selectSeedEmailsForPinterest(emails)).toEqual(selected)

    const boards = new Set()
    for (const email of emails) {
      const url = pickSeedPinterestBoardUrl(email, selected)
      if (selected.has(email)) {
        expect(SEED_PINTEREST_BOARD_URLS).toContain(url)
        expect(pickSeedPinterestBoardUrl(email, selected)).toBe(url)
        boards.add(url)
      } else {
        expect(url).toBeNull()
      }
    }
    expect(boards.size).toBeGreaterThan(1)
  })

  test('about 80% of seed users already liked the owner account', () => {
    const emails = seedProfiles.map((profile) => profile.email)
    const likers = selectSeedEmailsThatLikeHeyab(emails)
    expect(likers.size).toBe(Math.round(emails.length * 0.8))
    expect(selectSeedEmailsThatLikeHeyab(emails)).toEqual(likers)
    for (const email of likers) expect(emails).toContain(email)
  })
})
