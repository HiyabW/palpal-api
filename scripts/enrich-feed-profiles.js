/**
 * Idempotent patch for seed.* profiles used in feed mockup QA (KAN-64/65/67).
 * Ensures every seed candidate has social links + ≥1 Q&A prompt so feed cards
 * can interleave answers between photos like the mockup.
 *
 * Note: isVerified is set by npm run seed / seed-data (direct DB), not via
 * /auth/survey — clients must not be able to self-verify through survey.
 *
 * Usage:
 *   API_BASE=https://padpal-api.vercel.app node scripts/enrich-feed-profiles.js
 */
try {
  // Optional local .env; production enrichment uses API_BASE env only.
  require('dotenv').config()
} catch {
  /* dotenv not installed in lean environments */
}

const {
  REQUIRED_SIGNUP_PROMPT,
  seedProfiles,
  buildSeedPrompts,
  buildSeedSocials,
} = require('./seed-data')

const API_BASE = (process.env.API_BASE || 'http://localhost:3007').replace(
  /\/$/,
  ''
)
const SEED_PASSWORD = process.env.SEED_PASSWORD || 'SeedPass123!'

/** Mockup-aligned answer for Gina (home-feed / KAN-64 fixture). */
const GINA_PROMPTS = [
  {
    ...REQUIRED_SIGNUP_PROMPT,
    answer: 'peppa pig and i will not be explaining any further ✋.',
  },
  {
    id: 'home-vibe',
    emoji: '🏠',
    prompt: 'The vibe I want at home is...',
    answer: 'quiet mornings, shared playlists, and zero sink drama.',
  },
]

/**
 * Build survey patches for every seed profile so feed QA always has ≥1 prompt.
 * Gina keeps the mockup-specific peppa-pig answer; everyone else uses
 * deterministic buildSeedPrompts(email).
 */
function buildEnrichments() {
  return seedProfiles.map((profile) => {
    const socials = buildSeedSocials(profile.email)
    const prompts =
      profile.email === 'seed.gina@padpal.dev'
        ? GINA_PROMPTS
        : profile.prompts?.length
          ? profile.prompts
          : buildSeedPrompts(profile.email)

    return {
      email: profile.email,
      patch: {
        ...socials,
        prompts,
      },
    }
  })
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function login(email, password, { attempts = 4 } = {}) {
  let lastErr
  for (let i = 0; i < attempts; i += 1) {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    const raw = await res.text()
    if (res.status === 429) {
      lastErr = new Error(`login failed for ${email}: ${res.status} ${raw}`)
      // authLimiter is 5 / 15m per IP — wait and retry instead of burning the loop.
      await sleep(Math.min(60_000, 5_000 * 2 ** i))
      continue
    }
    const setCookie = res.headers.getSetCookie?.() || []
    const cookie = setCookie.map((c) => c.split(';')[0]).join('; ')
    if (!res.ok) {
      throw new Error(`login failed for ${email}: ${res.status} ${raw}`)
    }
    return cookie
  }
  throw lastErr || new Error(`login failed for ${email}`)
}

async function survey(cookie, patch) {
  const res = await fetch(`${API_BASE}/auth/survey`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
    },
    body: JSON.stringify(patch),
  })
  const raw = await res.text()
  if (!res.ok) {
    throw new Error(`survey failed: ${res.status} ${raw}`)
  }
  return raw
}

async function main() {
  const enrichments = buildEnrichments()
  console.log(
    `Enriching ${enrichments.length} feed profiles via ${API_BASE} (≥1 prompt each)`
  )
  let failures = 0
  for (const entry of enrichments) {
    try {
      const cookie = await login(entry.email, SEED_PASSWORD)
      await survey(cookie, entry.patch)
      console.log(
        `ok ${entry.email} prompts=${entry.patch.prompts.length}`
      )
      // Stay under the shared IP auth rate limit when enriching many seeds.
      await sleep(1500)
    } catch (err) {
      failures += 1
      console.error(`fail ${entry.email}:`, err.message || err)
    }
  }
  if (failures) {
    process.exitCode = 1
    console.error(`Finished with ${failures} failure(s)`)
  } else {
    console.log(
      'Done. Feed Redis cache TTL is ~5m — refresh after expiry if cards still look empty.'
    )
  }
}

if (require.main === module) {
  main()
}

module.exports = {
  buildEnrichments,
  GINA_PROMPTS,
}
