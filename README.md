# PadPal API

REST API and WebSocket server for PadPal, a roommate-matching platform. It handles auth, scored feed ranking, matches, listings, chat, and profile image uploads.

## Setup

```bash
npm install
cp .env.example .env
npm start
```

The server listens on `PORT` (default `3007`). Fill in MongoDB, JWT secrets, Redis, and AWS S3 values in `.env`. Set `LOG_LEVEL` (`debug`, `info`, `warn`, or `error`) to control log volume. Logs are single-line JSON when `NODE_ENV=production`. Generate JWT secrets with:

```bash
node -e "require('crypto').randomBytes(64).toString('hex')"
```

## Scripts

| Command | Purpose |
| --- | --- |
| `npm start` | Run the API with nodemon |
| `npm run seed` | Seed swipe users |
| `npm run seed:chat` | Seed chat users and messages |

Manual requests live in `rest.http`. Interactive docs are at `/api-docs` (raw spec at `/api-docs.json`).

## Layout

- `app.js` — Express app, HTTP server, and Socket.io
- `routes/` — HTTP handlers
- `models/` — Mongoose models
- `helpers/` — auth, validation, feed scoring, Redis, S3, sockets
- `scripts/` — seeds, feed benchmark, index checks, image migration

## Routes

All routes except `/auth` and `/health` require an access token (cookie or `Authorization: Bearer`). `GET /health` returns 200 when MongoDB is connected and 503 otherwise. Failed requests return `{ error: { status, message, requestId } }` and the same id in the `x-request-id` response header.

| Prefix | What it does |
| --- | --- |
| `/auth` | Register, login, survey, refresh, logout, current user |
| `/feed` | Ranked roommate feed |
| `/match` | Save a swipe, list matches, unmatch |
| `/chat` | List chats, load messages, send a message |
| `/images` | Presign, save, and delete profile images in S3 |
| `/listings` | Create, update, publish, and archive listings |

Socket.io authenticates with the same access token (handshake auth or cookie) and joins the user to a room named with their user id.
