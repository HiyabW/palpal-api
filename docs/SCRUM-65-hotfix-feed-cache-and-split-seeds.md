# SCRUM-65 — Hotfix: feed cache stale empties + split dev seeds

**Type:** Hotfix  
**Priority:** High  
**Status:** Done

## Problem

1. **Stale empty Redis feed cache** — When the feed returns zero candidates (e.g. after `seed:chat` creates outgoing swipe records), Redis caches that empty payload for 5 minutes. Clearing matches or re-seeding does not invalidate the cache, so `/feed` keeps returning `{"compatibleUsers":{},"scoring":[],"images":{}}` even when MongoDB has swipeable users.

2. **Single seed script mixes two dev workflows** — `npm run seed` upserts profiles *and* pre-matches + chat messages with `heyabw@gmail.com`. That is ideal for chat testing but wipes the swipe feed because the feed excludes anyone the current user has an outgoing `matches` row for (regardless of `isAMatch`).

## Solution

### Feed cache (Redis)

- Do **not** write empty feed payloads to Redis.
- On cache read, treat a cached empty payload as a **cache miss**, delete the stale key, and re-query MongoDB.
- Invalidate feed cache on `unmatch` (same as `saveMatch`).

### Split seeds

| Script | npm command | Purpose |
|--------|-------------|---------|
| `scripts/seed-swipe-users.js` | `npm run seed:swipe` | Upsert dev profiles; remove `heyabw@gmail.com` → seed outgoing match rows; invalidate feed cache. Use before swipe/feed testing. |
| `scripts/seed-chat-users.js` | `npm run seed:chat` | Upsert dev profiles; create mutual matches + numbered chat messages with `heyabw@gmail.com`. Use before chat testing. |

Shared profile data lives in `scripts/seed-data.js`.

`npm run seed` aliases `seed:swipe` (default dev workflow).

## Acceptance criteria

- [x] After an empty feed is cached, a subsequent request returns live DB candidates without waiting for TTL expiry.
- [x] `npm run seed:swipe` leaves `heyabw@gmail.com` with a non-empty feed (assuming profile/city/gender prefs align).
- [x] `npm run seed:chat` populates chats/matches for `heyabw@gmail.com` without being the default seed command.
- [x] `unmatch` invalidates the requester's feed cache.

## Test plan

1. Run `npm run seed:chat`, open feed as `heyabw@gmail.com` → empty (expected).
2. Run `npm run seed:swipe`, refresh feed → candidates appear immediately (no 5-minute wait).
3. Swipe once, confirm cache invalidation still works via `saveMatch`.
4. Run `npm run seed:chat`, open chats → mutual matches and messages present.

## Follow-ups (out of scope)

- Feed pipeline could exclude only outgoing swipes the user actually performed (not seed-injected rows), or `unmatch` could delete match documents instead of flipping `isAMatch`.
- Invalidate feed cache from seed scripts when `REDIS_URL` is set (implemented in seed runners).
