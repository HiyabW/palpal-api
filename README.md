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

## Health

`GET /health` returns Mongo readiness (`mongo: up|connecting|down`), whether `REDIS_URL` is set, and `vercel` flag. Use it for uptime checks. `GET /` remains a plain banner for quick smoke tests.

## Hosting notes

- **Vercel (current):** deploys as a serverless function via `api/index.js` + `vercel.json`. Production branch is `padpal-v2`. Socket.io is disabled on Vercel (`VERCEL=1`); REST chat still works; realtime needs a long-lived host.
- Required project env vars (Production + Preview): `MONGODB_URI`, `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET`, and the S3 vars from `.env.example`. `REDIS_URL` is optional.
- **Leaving Render free-tier sleep:** free Render web services spin down after idle traffic. To stay awake you need a paid always-on instance (or an external cron hitting `/health`). Prefer Vercel + managed Mongo/Redis for the current stack; if you keep Render, set a paid plan and point health checks at `/health`.

## Layout

- `app.js` — Express app, HTTP server, and Socket.io
- `routes/` — HTTP handlers
- `models/` — Mongoose models
- `helpers/` — auth, validation, feed scoring, Redis, S3, realtime (Ably)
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
| `/moderation` | Report and block users or listings |

Socket.io authenticates with the same access token (handshake auth or cookie) and joins the user to a room named with their user id.
