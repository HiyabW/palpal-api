# PATCH /auth/profile — design

Date: 2026-12-10  
Branch target: `padpal-v2`  
Status: approved for spec review

## Goal

Give clients one authenticated edit endpoint for profile text, social links, and the desired set of profile photos, without breaking onboarding (`POST /auth/survey`) or the existing S3 upload flow (`POST /images/presignUpload`).

## Decisions

| Topic | Choice |
|---|---|
| Approach | New `PATCH /auth/profile` + shared field-update helper; keep survey |
| Photo sync | Desired-set replace when `images` is present |
| Socials | Reuse existing User fields `instagram`, `tiktok`, `twitter` (already on survey/seeds) |
| Survey | Remains onboarding path; no image sync; shares field-update helper |
| Incremental image routes | Keep `/images/addImages`, `/deleteImage`, `/deleteImages` |

## API

### `PATCH /auth/profile`

- Auth: same as survey (access token cookie or Bearer).
- Validation: Joi object, `.min(1)` — at least one top-level key required.
- Body (all keys optional except that constraint):
  - Same allowlist as survey text/profile fields on `padpal-v2`, including existing socials and prompts: `username`, `phone`, `name`, `age`, `gender`, `genderPreferences`, `agePreferences`, `budget`, `city`, `roomsMode`, `cleanlinessPreferences`, `guestPreferences`, `leaseType`, `petPreferences`, `smokerPreferences`, `bio`, `expectedMoveOut`, `hobbies`, `instagram`, `twitter`, `tiktok`, `prompts` (plus any other keys already allowlisted on survey)
  - Socials: plain strings (handles or URLs), `trim`, `max(300)`, `""` clears — match current survey Joi; do **not** force `@`-stripping or URL canonicalization in this change (seeds already store full profile URLs)
  - `images`: `string[]` of public S3 profile URLs already uploaded via presign
    - **omit** → do not touch photos
    - **`[]`** → delete all tracked profile images for the user (Mongo + S3)
    - **`[...]`** → sync Mongo (+ S3 deletes for removed URLs) to exactly that list; array order is the stored order

### Response

```json
{
  "isOnboarded": true,
  "user": { "...profile fields without password..." },
  "images": [{ "image": "https://...", "position": 0 }]
}
```

### Unchanged

- `POST /auth/survey` — onboarding / partial profile prefs (already includes socials/prompts); **no `images` desired-set** on this path
- `POST /images/presignUpload` — clients still upload bytes to S3 first, then pass `imageUrl`s into PATCH `images` (or the existing add/delete routes)
- `POST /images/addImages` / `deleteImage` / `deleteImages` — remain for incremental or admin-style use

## Data model

### User

No new social fields — `instagram`, `twitter`, and `tiktok` already exist as optional strings. PATCH reads/writes them through the shared helper the same way survey does.

### Image

Add:

- `position` — `Number`, required for new writes; used so desired-set order is stable and index `0` remains the practical PFP (`getChats` / feed consumers that take the first image).

Index: `{ owner: 1, position: 1 }`.

Legacy rows without `position`: first PATCH that includes `images` rewrites positions `0..n-1`. Until then, read paths that need order **sort by `_id` ascending** when `position` is missing.

## Shared field-update helper

Extract logic currently inline in `POST /auth/survey` into a reusable helper (e.g. `helpers/profileUpdate.js` or extend `helpers/onboarding.js`):

1. Drop keys whose value is `undefined` (partial update).
2. Normalize `username` via existing `normalizeUsername`; reject conflicts with **409**.
3. Pass through socials as trimmed strings (including `""` clears), matching survey — no new normalization beyond what survey already does.
4. Preserve existing survey side behaviors already on `padpal-v2` when those fields are present (e.g. prompt normalization, phone re-verify reset).
5. Merge with existing user for `hasSlimOnboardingComplete`; set `isOnboarded: true` when complete.
6. Set `lastActiveAt` to now.
7. `$set` allowlisted fields only (never password/email from this path).

`POST /auth/survey` calls this helper with survey-validated fields only.  
`PATCH /auth/profile` calls this helper, then runs image sync if `images` was present.

## Image desired-set algorithm

When `req.body.images` is present (including `[]`):

1. Validate every entry is a string, not `data:`, passes `isAllowedImageUrl`, and `isOwnedImageKey` for `req.user._id`. Else **400** / **403**.
2. Reject duplicate URLs in the array → **400**.
3. Load current `Image` docs for the user.
4. **Removed** (in DB, not in desired set): `deleteObject(key)` then delete Mongo doc. If S3 delete throws, log and still remove the Mongo doc so the profile does not keep a URL the client asked to drop; do not fail the whole request solely for that S3 error.
5. **Added** (in desired set, not in DB): insert `Image` with `owner` + `image`.
6. **Positions**: for each URL in desired-set order, set `position` to `0..n-1` (update existing docs and new docs).
7. Orphan S3 objects never recorded in Mongo remain untouched (same as today).

Profile `$set` / Image writes failing after validation → **500**.

## Errors

| Condition | Status |
|---|---|
| Empty body / Joi failure | 400 |
| Bad or non-bucket image URL | 400 |
| Image key not owned by caller | 403 |
| Duplicate URLs in `images` | 400 |
| Username taken | 409 |
| User not found | 404 |
| Auth missing/invalid | 401 |

## Testing

- PATCH text-only: fields update; images unchanged
- Socials: update / clear with `""` same as survey
- `images` add / reorder (positions) / remove (Mongo + S3 delete invoked) / `[]` clears all
- Foreign or non-bucket URL rejected
- Username conflict → 409; empty body → 400
- Survey still updates allowlisted fields + onboarding via shared helper with no image side effects

## Docs / rollout

### Swagger / OpenAPI (required)

Update `docs/openapi.js` (this repo’s Swagger source) in the same implementation PR:

- Add path `PATCH /auth/profile` with summary, description (partial update; `images` desired-set semantics; omit vs `[]`), security, request body schema, and responses (`200`, `400`, `401`, `403`, `404`, `409`)
- Add/extend component schemas: e.g. `ProfilePatchRequest` (survey fields + socials + optional `images` string array), `ProfilePatchResponse` (`isOnboarded`, `user` without password, `images` with `position`)
- Ensure `Image` / profile image schemas expose `position` where images are returned
- Update any existing copy that says profile edits only go through `POST /auth/survey` or photo changes only through `/images/*` (e.g. account-settings / change-password descriptions) so they point at `PATCH /auth/profile` for edit-profile + desired-set photos
- Keep survey docs as onboarding; note that survey does not accept the `images` desired-set

Also add `rest.http` examples for `PATCH /auth/profile`.

### Ship

- Ship on `padpal-v2`
- Clients: onboard via survey; upload via presign; edit screen calls PATCH with the full remaining URL list
- No User-field migration; Image `position` backfilled on first desired-set sync

## Out of scope

- Changing how listing photos are stored
- Deleting orphan S3 keys not present in Mongo
- Removing `/images/addImages` or survey
- Canonicalizing social URLs vs handles
- Frontend / mobile UI work
