# Phone SMS verification (KAN-59)

Uses **Twilio Verify** for OTP delivery.

## Env vars (server only)

| Variable | Required for production SMS |
|---|---|
| `TWILIO_ACCOUNT_SID` | yes |
| `TWILIO_AUTH_TOKEN` | yes |
| `TWILIO_VERIFY_SERVICE_SID` | yes |
| `TWILIO_VERIFY_MOCK` | optional — set `1` to force mock OTP (`000000`) |

When Twilio is **not** configured:

- `NODE_ENV=test` → mock OTP `000000`
- local/dev without Twilio → mock OTP `000000`
- production without Twilio → `503 Phone verification is not configured`

## Endpoints

- `POST /auth/phone/send-code` `{ "phone": "6619772543" }` (auth + rate limit)
- `POST /auth/phone/verify-code` `{ "phone": "6619772543", "code": "123456" }`  
  On success sets `phone` + `phoneVerifiedAt` on the user.

Changing `phone` via `POST /auth/survey` clears `phoneVerifiedAt`.

Invites by phone require the invitee to already have `phoneVerifiedAt`.

## Ops notes

- Register US **A2P 10DLC** before production SMS traffic.
- Never put Twilio secrets in the frontend.
