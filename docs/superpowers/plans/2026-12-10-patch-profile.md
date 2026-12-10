# PATCH /auth/profile Implementation Plan

> **For agentic workers:** Execute task-by-task. Steps use checkbox syntax.

**Goal:** Add `PATCH /auth/profile` with shared field updates, desired-set image sync, and Swagger updates on `padpal-v2`.

**Architecture:** Extract survey field-update into `helpers/profileUpdate.js`; add `helpers/syncProfileImages.js` for desired-set S3/Mongo sync; wire `PATCH /auth/profile`; keep survey as a thin caller; document in `docs/openapi.js`.

**Tech Stack:** Express, Mongoose, Joi, Jest/Supertest, AWS S3 SDK

## Global Constraints

- Reuse existing `instagram` / `twitter` / `tiktok` fields (no new User fields for socials)
- `images` omitted = no photo change; `[]` = clear all tracked; array = exact desired set
- Update Swagger (`docs/openapi.js`) in the same PR
- Branch: `cursor/patch-profile-design-9b4b` → `padpal-v2`

---

### Task 1: Helpers + Image.position

- [ ] Add `position` to Image model + compound index
- [ ] Create `helpers/profileUpdate.js` from survey logic
- [ ] Create `helpers/syncProfileImages.js` for desired-set sync
- [ ] Commit

### Task 2: Validation + route

- [ ] Add `profilePatchSchema` (survey fields + `images` array)
- [ ] Refactor survey to use `applyProfileUpdate`
- [ ] Add `PATCH /auth/profile`
- [ ] Sort image reads by `position` then `_id` in feed/chat
- [ ] Commit

### Task 3: Swagger + rest.http + tests

- [ ] Document PATCH in `docs/openapi.js`; fix changePassword copy
- [ ] Add rest.http example
- [ ] Add `tests/profilePatch.test.js` (mock S3 delete)
- [ ] Run `npm test`
- [ ] Commit + push + update PR
