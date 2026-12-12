# PadPal API

Express + Socket.io API (CommonJS) for roommate matching. MongoDB via Mongoose, Redis for feed caching, S3 for profile images, JWT auth via cookie or `Authorization: Bearer`.

## Layout

- `app.js` mounts routes and starts the HTTP server. `/auth` is public; every other prefix uses `verifyAccessToken`.
- `routes/` are thin handlers. Wrap async work in `asyncHandler`. Validate bodies with Joi schemas from `helpers/validationSchema.js` and `helpers/validate.js`. Throw `http-errors`; the error handler in `app.js` shapes the response.
- `models/` own persistence. `helpers/` own scoring, auth, storage, Redis, and sockets.
- `req.user._id` is the authenticated user id (JWT `aud`).

## Conventions

- Match the surrounding file: CommonJS `require` / `module.exports`, existing naming, and the local semicolon style.
- Keep route handlers small. Put reusable logic in `helpers/`.
- Do not commit `.env` or secrets. Copy new env vars into `.env.example` with placeholders only.
- Do not add dependencies, scripts, or docs the change does not need.

## Before every PR

Always run the `padpal-cleanup`, `padpal-lint` and `padpal-test` skills (in `.claude/skills/`) on the code you changed, in that order, then make sure `npm run lint` and `npm test` pass. Commit what they produce in the same PR. Branches are `feature/KAN-XXX-short-kebab-title` off `padpal-v2`, and PRs target `padpal-v2` with the template in the frontend repo's `WORKFLOW.md`.

## Comments

Every file starts with a `@fileoverview` JSDoc block and every function has a JSDoc block with a description, `@param` and `@returns` (enforced by `padpal-lint`).

Beyond those docblocks, 
Add a comment only when the code cannot be understood without it — a non-obvious invariant, a workaround, or a constraint the names do not show.

Do not add comments that restate the code, narrate a change, or mark sections. Do not leave commented-out code. Prefer a clearer name or a smaller function over a comment.
