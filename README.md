# PadPal API

REST API and WebSocket server for PadPal, a roommate-matching platform. It handles auth, scored feed ranking, matches, listings, chat, and profile image uploads.

## Setup

```bash
npm install
cp .env.example .env
npm start
```

The server listens on `PORT` (default `3007`). Fill in MongoDB, JWT secrets, Redis, and AWS S3 values in `.env`. Generate JWT secrets with:

```bash
node -e "require('crypto').randomBytes(64).toString('hex')"
```

## Scripts

| Command | Purpose |
| --- | --- |
| `npm start` | Run the API with nodemon |
| `npm test` | Run API tests (Jest + in-memory Mongo) |
| `npm run seed` | Seed swipe users |
| `npm run seed:chat` | Seed chat users and messages |

Manual requests live in `rest.http`. Interactive docs are at `/api-docs` (raw spec at `/api-docs.json`).

## Vercel

This API deploys as a Vercel serverless function via `api/index.js` + `vercel.json`.

- Production branch: `padpal-v2` (stable project URL updates on every push/merge to that branch)
- Required project env vars (Production + Preview): `MONGODB_URI`, `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET`, and the S3 vars from `.env.example`. `REDIS_URL` is optional.
- Socket.io is disabled on Vercel (`VERCEL=1`). REST chat still works; realtime events need a long-lived host.

## Layout

- `app.js` — Express app, HTTP server, and Socket.io
- `routes/` — HTTP handlers
- `models/` — Mongoose models
- `helpers/` — auth, validation, feed scoring, Redis, S3, sockets
- `scripts/` — seeds, feed benchmark, index checks, image migration

## Routes

All routes except `/auth` require an access token (cookie or `Authorization: Bearer`).

| Prefix | What it does |
| --- | --- |
| `/auth` | Register, login, survey, refresh, logout, current user |
| `/feed` | Ranked roommate feed |
| `/match` | Save a swipe, list matches, unmatch |
| `/chat` | List chats, load messages, send a message |
| `/images` | Presign, save, and delete profile images in S3 |
| `/listings` | Create, update, publish, and archive listings |

Socket.io authenticates with the same access token (handshake auth or cookie) and joins the user to a room named with their user id.
