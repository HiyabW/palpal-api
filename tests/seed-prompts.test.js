const {
  REQUIRED_SIGNUP_PROMPT,
  seedProfiles,
  buildSeedPrompts,
  buildSeedSocials,
  seedIsVerified,
} = require('../scripts/seed-data')
const {
  FEED_MAX_MILES,
  getNeighborhood,
  haversineMiles,
  userPoint,
} = require('../helpers/neighborhoods')

describe('seed prompts + verification', () => {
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

  test('about 80% of seed profiles stay inside the Santa Monica feed radius', () => {
    const origin = getNeighborhood('santa-monica')
    expect(origin).toBeTruthy()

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
})
