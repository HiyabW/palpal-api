const {
  REQUIRED_SIGNUP_PROMPT,
  SEED_PINTEREST_BOARD_URLS,
  seedProfiles,
  buildSeedPrompts,
  buildSeedSocials,
  seedIsVerified,
  selectSeedEmailsForPinterest,
  pickSeedPinterestBoardUrl,
} = require('../scripts/seed-data')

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
})
