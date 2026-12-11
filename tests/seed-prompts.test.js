const {
  REQUIRED_SIGNUP_PROMPT,
  SEED_USER_COUNT,
  SEED_PINTEREST_BOARD_URLS,
  seedProfiles,
  buildSeedPrompts,
  buildSeedSocials,
  seedIsVerified,
  seedPhotoCount,
  selectSeedEmailsForPinterest,
  pickSeedPinterestBoardUrl,
} = require('../scripts/seed-data')
const {
  FEED_MAX_MILES,
  getNeighborhood,
  haversineMiles,
  userPoint,
} = require('../helpers/neighborhoods')
const { candidateInMoveInWindow } = require('../helpers/moveIn')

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

  test('seed move-in dates vary across 2027 with mixed flexibility', () => {
    const years = new Set()
    const months = new Set()
    const flexValues = new Set()

    for (const profile of seedProfiles) {
      const moveIn = new Date(profile.expectedMoveOut)
      expect(moveIn.getUTCFullYear()).toBe(2027)
      years.add(moveIn.getUTCFullYear())
      months.add(moveIn.getUTCMonth())
      expect(typeof profile.moveInFlexibilityMonths).toBe('number')
      expect(profile.moveInFlexibilityMonths).toBeGreaterThanOrEqual(0)
      expect(profile.moveInFlexibilityMonths).toBeLessThanOrEqual(6)
      flexValues.add(profile.moveInFlexibilityMonths)
    }

    expect(years).toEqual(new Set([2027]))
    expect(months.size).toBeGreaterThanOrEqual(6)
    expect(flexValues.size).toBeGreaterThanOrEqual(3)
  })

  test('about 80% of seed profiles stay inside the Santa Monica feed radius', () => {
    const origin = getNeighborhood('santa-monica')
    const inRange = seedProfiles.filter((profile) => {
      const point = userPoint(profile)
      expect(point).toBeTruthy()
      return haversineMiles(origin.lat, origin.lng, point.lat, point.lng) <= FEED_MAX_MILES
    })
    const ratio = inRange.length / seedProfiles.length
    expect(ratio).toBeGreaterThanOrEqual(0.8)
    expect(ratio).toBeLessThan(1)
    expect(seedProfiles.some((profile) => profile.metro === 'new-york')).toBe(true)
  })

  test('mid-2027 ±6 months keeps all seed move-ins in the heyab test window', () => {
    const viewer = {
      expectedMoveOut: new Date(Date.UTC(2027, 5, 15)),
      moveInFlexibilityMonths: 6,
    }
    const today = new Date('2026-12-11T00:00:00.000Z')
    const inWindow = seedProfiles.filter((profile) =>
      candidateInMoveInWindow(viewer, profile.expectedMoveOut, today)
    )
    expect(inWindow).toHaveLength(seedProfiles.length)
  })
})
