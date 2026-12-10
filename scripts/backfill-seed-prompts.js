/**
 * Direct Mongo backfill: ensure every seed.* user has ≥1 prompt (+ socials).
 * Prefer this when /auth/login is rate-limited and enrich-feed-profiles.js cannot run.
 *
 * Usage:
 *   MONGODB_URI=... node scripts/backfill-seed-prompts.js
 *   # optional: also clear heyab feed cache when REDIS_URL is set
 *   REDIS_URL=... MONGODB_URI=... node scripts/backfill-seed-prompts.js
 */
try {
  require('dotenv').config()
} catch {
  /* optional */
}

const mongoose = require('mongoose')
const User = require('../models/userModels')
const {
  HEYAB_EMAIL,
  seedProfiles,
  buildSeedPrompts,
  buildSeedSocials,
} = require('./seed-data')
const { GINA_PROMPTS } = require('./enrich-feed-profiles')
const { invalidateFeedCache } = require('../helpers/redis')

async function main() {
  const uri = process.env.MONGODB_URI
  if (!uri) {
    throw new Error('MONGODB_URI is required')
  }

  await mongoose.connect(uri)
  console.log('Connected')

  let updated = 0
  for (const profile of seedProfiles) {
    const socials = buildSeedSocials(profile.email)
    const prompts =
      profile.email === 'seed.gina@padpal.dev'
        ? GINA_PROMPTS
        : profile.prompts?.length
          ? profile.prompts
          : buildSeedPrompts(profile.email)

    const result = await User.updateOne(
      { email: profile.email },
      {
        $set: {
          prompts,
          instagram: socials.instagram,
          tiktok: socials.tiktok,
          ...(socials.twitter ? { twitter: socials.twitter } : {}),
        },
      }
    )

    if (result.matchedCount === 0) {
      console.warn(`missing ${profile.email}`)
      continue
    }
    updated += 1
    console.log(
      `ok ${profile.email} prompts=${prompts.length} modified=${result.modifiedCount}`
    )
  }

  const heyab = await User.findOne({ email: HEYAB_EMAIL }).select('_id email')
  if (heyab?._id) {
    await invalidateFeedCache(String(heyab._id))
    console.log(`invalidated feed cache for ${heyab.email}`)
  } else {
    console.warn(`heyab user ${HEYAB_EMAIL} not found — skip cache invalidate`)
  }

  console.log(`Done. Updated ${updated}/${seedProfiles.length} seed users.`)
  await mongoose.disconnect()
}

main().catch(async (err) => {
  console.error(err)
  try {
    await mongoose.disconnect()
  } catch {
    /* ignore */
  }
  process.exit(1)
})
