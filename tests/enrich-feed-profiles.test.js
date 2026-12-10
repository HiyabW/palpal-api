const {
  buildEnrichments,
  GINA_PROMPTS,
} = require('../scripts/enrich-feed-profiles')
const {
  REQUIRED_SIGNUP_PROMPT,
  seedProfiles,
} = require('../scripts/seed-data')

describe('enrich-feed-profiles', () => {
  test('covers every seed profile with ≥1 catalog prompt', () => {
    const enrichments = buildEnrichments()
    expect(enrichments.length).toBe(seedProfiles.length)

    for (const entry of enrichments) {
      expect(entry.email).toMatch(/^seed\./)
      expect(Array.isArray(entry.patch.prompts)).toBe(true)
      expect(entry.patch.prompts.length).toBeGreaterThanOrEqual(1)
      expect(entry.patch.prompts[0]).toMatchObject({
        emoji: REQUIRED_SIGNUP_PROMPT.emoji,
        prompt: REQUIRED_SIGNUP_PROMPT.prompt,
      })
      expect(String(entry.patch.prompts[0].answer).trim().length).toBeGreaterThan(
        0
      )
      expect(entry.patch.instagram).toMatch(/^https:\/\/instagram\.com\//)
      expect(entry.patch.tiktok).toMatch(/^https:\/\/www\.tiktok\.com\/@/)
    }
  })

  test('Gina keeps the mockup peppa-pig hear-me-out answer', () => {
    const gina = buildEnrichments().find(
      (entry) => entry.email === 'seed.gina@padpal.dev'
    )
    expect(gina.patch.prompts).toEqual(GINA_PROMPTS)
    expect(gina.patch.prompts[0].answer).toMatch(/peppa pig/i)
  })
})
