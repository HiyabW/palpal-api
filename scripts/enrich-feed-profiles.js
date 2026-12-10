/**
 * Idempotent patch for seed.* profiles used in feed mockup QA (KAN-65).
 * Adds social links, Q&A prompts, and a recent createdAt on select users
 * so the feed can show "New here", social icons, and interleaved prompts.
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

const API_BASE = (process.env.API_BASE || 'http://localhost:3007').replace(/\/$/, '')
const SEED_PASSWORD = process.env.SEED_PASSWORD || 'SeedPass123!'

const ENRICHMENTS = [
  {
    email: 'seed.gina@padpal.dev',
    patch: {
      instagram: 'https://instagram.com/gina.padpal',
      twitter: 'https://x.com/gina_padpal',
      tiktok: 'https://www.tiktok.com/@gina.padpal',
      joinedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
      createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
      prompts: [
        {
          emoji: '🌶️',
          prompt: 'My biggest hear me out...',
          answer: 'peppa pig and i will not be explaining any further ✋.',
        },
        {
          emoji: '🏠',
          prompt: 'The vibe I want at home is...',
          answer: 'quiet mornings, shared playlists, and zero sink drama.',
        },
      ],
    },
  },
  {
    email: 'seed.maya@padpal.dev',
    patch: {
      instagram: 'https://instagram.com/maya.padpal',
      twitter: 'https://x.com/maya_padpal',
      joinedAt: new Date(Date.now() - 12 * 24 * 60 * 60 * 1000).toISOString(),
      createdAt: new Date(Date.now() - 12 * 24 * 60 * 60 * 1000).toISOString(),
      prompts: [
        {
          emoji: '✨',
          prompt: 'A green flag in a roommate is...',
          answer: 'someone who texts before having people over.',
        },
      ],
    },
  },
  {
    email: 'seed.hannah@padpal.dev',
    patch: {
      tiktok: 'https://www.tiktok.com/@hannah.padpal',
      prompts: [
        {
          emoji: '🍜',
          prompt: 'I will always share...',
          answer: 'my leftover takeout and the aux cord.',
        },
      ],
    },
  },
]

async function login(email, password) {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const raw = await res.text()
  const setCookie = res.headers.getSetCookie?.() || []
  const cookie = setCookie.map((c) => c.split(';')[0]).join('; ')
  if (!res.ok) {
    throw new Error(`login failed for ${email}: ${res.status} ${raw}`)
  }
  return cookie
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
  console.log(`Enriching feed profiles via ${API_BASE}`)
  for (const entry of ENRICHMENTS) {
    try {
      const cookie = await login(entry.email, SEED_PASSWORD)
      await survey(cookie, entry.patch)
      console.log(`ok ${entry.email}`)
    } catch (err) {
      console.error(`fail ${entry.email}:`, err.message || err)
      process.exitCode = 1
    }
  }
}

main()
