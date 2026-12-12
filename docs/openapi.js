const objectId = {
    type: 'string',
    pattern: '^[a-fA-F0-9]{24}$',
    example: '673eed0fd24e7b1c05d6616e',
}

const errorResponse = (description) => ({
    description,
    content: {
        'application/json': {
            schema: { $ref: '#/components/schemas/ErrorResponse' },
        },
    },
})

const json = (schema, example) => ({
    description: 'Success',
    content: {
        'application/json': {
            schema,
            ...(example ? { example } : {}),
        },
    },
})

const bearerOrCookie = [{ bearerAuth: [] }, { accessTokenCookie: [] }]

const spec = {
    openapi: '3.0.3',
    info: {
        title: 'PadPal API',
        version: '1.0.0',
        description: [
            'REST API for PadPal, a roommate-matching platform.',
            '',
            'Protected routes accept either an httpOnly `accessToken` cookie or an `Authorization: Bearer <accessToken>` header. Register, login, and refresh set that cookie (1 hour) and a `refreshToken` cookie (7 days). Cookies are `Secure` and `SameSite=None` in production, and `SameSite=Lax` otherwise.',
            '',
            'Register and login are limited to 5 requests per 15 minutes per client.',
            '',
            'Socket.io uses the same access token (`handshake.auth.token` or the `accessToken` cookie) and joins the user to a room named with their user id. The server emits `match_created` with `{ matchedUserId }` and `new_message` with the saved chat document.',
        ].join('\n'),
    },
    servers: [
        { url: '/', description: 'This server' },
    ],
    tags: [
        { name: 'Health' },
        { name: 'Auth' },
        { name: 'Feed' },
        { name: 'Match' },
        { name: 'Chat' },
        { name: 'Images' },
        { name: 'Listings' },
    ],
    paths: {
        '/': {
            get: {
                tags: ['Health'],
                summary: 'Service banner',
                security: [],
                responses: {
                    200: {
                        description: 'Plain-text banner',
                        content: {
                            'text/html': {
                                schema: { type: 'string', example: 'PadPal API' },
                            },
                        },
                    },
                },
            },
        },
        '/auth/register': {
            post: {
                tags: ['Auth'],
                summary: 'Create an account',
                description: 'Creates a user, sets auth cookies, and returns the new user id. Rate limited.',
                security: [],
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/RegisterRequest' },
                        },
                    },
                },
                responses: {
                    200: json(
                        { $ref: '#/components/schemas/RegisterResponse' },
                        { id: '673eed0fd24e7b1c05d6616e' }
                    ),
                    400: errorResponse('Validation failed'),
                    409: errorResponse('Email is already registered'),
                    429: errorResponse('Too many attempts'),
                },
            },
        },
        '/auth/login': {
            post: {
                tags: ['Auth'],
                summary: 'Log in',
                description: 'Checks email and password, updates lastActiveAt, and sets auth cookies. Rate limited.',
                security: [],
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/LoginRequest' },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/LoginResponse' }),
                    400: errorResponse('Validation failed'),
                    401: errorResponse('Username/password not valid'),
                    404: errorResponse('User not registered'),
                    429: errorResponse('Too many attempts'),
                },
            },
        },
        '/auth/prompt-catalog': {
            get: {
                tags: ['Auth'],
                summary: 'Funny prompt catalog for signup and settings',
                description:
                    'Returns the prepicked funny prompt catalog. Profiles store 1–3 answers chosen from this list (KAN-123). Clients may only submit answers whose `prompt`/`id` appear here.',
                security: [],
                responses: {
                    200: json({ $ref: '#/components/schemas/PromptCatalogResponse' }),
                },
            },
        },
        '/auth/me': {
            get: {
                tags: ['Auth'],
                summary: 'Current user',
                security: bearerOrCookie,
                responses: {
                    200: json({ $ref: '#/components/schemas/MeResponse' }),
                    401: errorResponse('Missing or invalid access token'),
                    404: errorResponse('User not found'),
                },
            },
        },
        '/auth/survey': {
            post: {
                tags: ['Auth'],
                summary: 'Update profile and onboarding answers',
                description: [
                    'Partial update for onboarding. At least one field is required.',
                    'A leading `@` is stripped from username and the value is stored lowercase.',
                    '`isOnboarded` becomes true once age, agePreferences, budget, city, gender, genderPreferences, username, phone, and the required signup fun prompt answer are all set.',
                    '`prompts` must use catalog entries from `GET /auth/prompt-catalog` (1–3 answers). Profile photos are also limited to 1–3.',
                    'Does not accept an `images` desired-set — use `PATCH /auth/profile` (or `/images/*`) for photos.',
                ].join(' '),
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/SurveyRequest' },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/SurveyResponse' }),
                    400: errorResponse('Validation failed'),
                    401: errorResponse('Missing or invalid access token'),
                    404: errorResponse('User not found'),
                    409: errorResponse('Username is already taken'),
                },
            },
        },
        '/auth/integrations/config': {
            get: {
                tags: ['Auth'],
                summary: 'Integration hub apps',
                description:
                    'Apps the integration hub offers, in hub order. Apple Music is listed only when APPLE_MUSIC_ENABLED is on.',
                responses: {
                    200: json({
                        type: 'object',
                        properties: { providers: { type: 'array', items: { type: 'string' } } },
                    }),
                },
            },
        },
        '/auth/integrations/{provider}': {
            put: {
                tags: ['Auth'],
                summary: 'Connect a hub app from a public link',
                description: [
                    'Reads a pasted public link and saves a snapshot on the card: steam (profile, most played games),',
                    'spotify and appleMusic (playlist, album, artist or song), letterboxd (profile, latest films),',
                    'steam and letterboxd also take a username. goodreads (profile, favorite books), youtube (video or playlist) or strava (a public activity: share link from the app, activity URL or embed code; the card shows the Strava activity embed from `embedUrl`).',
                    'A card shows at most 3 apps (MAX_CARD_INTEGRATIONS in helpers/integrations.js), the Pinterest board included; replacing an app does not count twice.',
                ].join(' '),
                security: bearerOrCookie,
                parameters: [{ name: 'provider', in: 'path', required: true, schema: { type: 'string' } }],
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: {
                                type: 'object',
                                required: ['url'],
                                properties: { url: { type: 'string', maxLength: 500 } },
                            },
                        },
                    },
                },
                responses: {
                    200: json({ type: 'object', properties: { user: { $ref: '#/components/schemas/User' } } }),
                    400: errorResponse('The link is invalid, private or unreadable'),
                    401: errorResponse('Missing or invalid access token'),
                    404: errorResponse('App is not in the hub'),
                    409: errorResponse('The card already shows the most apps allowed'),
                },
            },
            delete: {
                tags: ['Auth'],
                summary: 'Remove a hub app from the card',
                security: bearerOrCookie,
                parameters: [{ name: 'provider', in: 'path', required: true, schema: { type: 'string' } }],
                responses: {
                    200: json({ type: 'object', properties: { user: { $ref: '#/components/schemas/User' } } }),
                    401: errorResponse('Missing or invalid access token'),
                    404: errorResponse('App is not in the hub'),
                },
            },
        },
        '/auth/profile': {
            patch: {
                tags: ['Auth'],
                summary: 'Edit profile (text, socials, desired-set photos)',
                description: [
                    'Partial update for the edit-profile screen. At least one field is required.',
                    'Accepts the same profile fields as `POST /auth/survey`, plus optional `images`.',
                    'When `images` is omitted, photos are left unchanged.',
                    'When `images` is `[]`, every tracked profile image is deleted from Mongo and S3.',
                    'When `images` is a non-empty array, it is the exact desired set (array order becomes `order`); URLs must already be uploaded via `/images/upload` (preferred) or `/images/presignUpload` and owned by the caller.',
                    'Incremental `/images/addImages` and `/images/deleteImage` remain available.',
                    '`pinterestBoardUrl` saves a public Pinterest board: the API stores the board link and up to 5 latest pins. An empty string or null removes it.',
                ].join(' '),
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/ProfilePatchRequest' },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/ProfilePatchResponse' }),
                    400: errorResponse('Validation failed'),
                    401: errorResponse('Missing or invalid access token'),
                    403: errorResponse('Image URL is not owned by the caller'),
                    404: errorResponse('User not found'),
                    409: errorResponse('Username is already taken'),
                },
            },
        },
        '/auth/refreshToken': {
            post: {
                tags: ['Auth'],
                summary: 'Rotate auth cookies',
                description: 'Reads the `refreshToken` cookie, then sets a new access token and refresh token. No request body.',
                security: [{ refreshTokenCookie: [] }],
                responses: {
                    200: json(
                        { $ref: '#/components/schemas/OkResponse' },
                        { ok: true }
                    ),
                    401: errorResponse('Missing or invalid refresh token'),
                },
            },
        },
        '/auth/logout': {
            delete: {
                tags: ['Auth'],
                summary: 'Clear auth cookies',
                security: [],
                responses: {
                    200: json(
                        { $ref: '#/components/schemas/OkResponse' },
                        { ok: true }
                    ),
                },
            },
        },
        '/auth/changePassword': {
            post: {
                tags: ['Auth'],
                summary: 'Change password (profile settings)',
                description:
                    'Requires the current password. Rate limited like other auth writes. Prefer `PATCH /auth/profile` for edit-profile text/socials and desired-set photos; `POST /auth/survey` remains for onboarding; incremental photo routes under `/images/*` remain available.',
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/ChangePasswordRequest' },
                        },
                    },
                },
                responses: {
                    200: json(
                        { $ref: '#/components/schemas/MessageOkResponse' },
                        { ok: true, message: 'Password updated.' }
                    ),
                    400: errorResponse('Validation failed'),
                    401: errorResponse('Current password is incorrect'),
                    404: errorResponse('User not found'),
                    429: errorResponse('Too many attempts'),
                },
            },
        },
        '/auth/deleteAccount': {
            post: {
                tags: ['Auth'],
                summary: 'Delete account and purge related data',
                description: [
                    'Hard-deletes the authenticated user and cascades profile images (S3 + DB),',
                    'matches, chats, conversations, listings they created, listing membership,',
                    'blocks, and reports. Clears auth cookies on success.',
                    'Optional `password` re-confirms ownership when the settings UI sends it.',
                ].join(' '),
                security: bearerOrCookie,
                requestBody: {
                    required: false,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/DeleteAccountRequest' },
                        },
                    },
                },
                responses: {
                    200: json(
                        { $ref: '#/components/schemas/MessageOkResponse' },
                        { ok: true, message: 'Account deleted.' }
                    ),
                    401: errorResponse('Password is incorrect'),
                    404: errorResponse('User not found'),
                    429: errorResponse('Too many attempts'),
                },
            },
        },
        '/auth/changeEmail': {
            post: {
                tags: ['Auth'],
                summary: 'Request account email change',
                description: [
                    'Requires the current password. Stores a pending email and confirmation token.',
                    'When SMTP is not configured (or `EMAIL_VERIFY_MOCK=1` / `NODE_ENV=test`), the response includes `confirmToken` for local confirmation.',
                    'Call `POST /auth/confirmEmailChange` to apply the new email. JWT identity remains the user id.',
                ].join(' '),
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/ChangeEmailRequest' },
                        },
                    },
                },
                responses: {
                    200: json(
                        { $ref: '#/components/schemas/ChangeEmailResponse' },
                        {
                            ok: true,
                            pendingEmail: 'new@example.com',
                            message: 'Check your inbox to confirm the new email.',
                            mock: true,
                            confirmToken: 'hex-token',
                        }
                    ),
                    400: errorResponse('Validation failed'),
                    401: errorResponse('Password is incorrect'),
                    409: errorResponse('Email is already registered'),
                    429: errorResponse('Too many attempts'),
                },
            },
        },
        '/auth/confirmEmailChange': {
            post: {
                tags: ['Auth'],
                summary: 'Confirm pending email change',
                description:
                    'Applies `pendingEmail` when the confirmation token is valid and unexpired. Auth cookies are refreshed when present.',
                security: [],
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/ConfirmEmailChangeRequest' },
                        },
                    },
                },
                responses: {
                    200: json(
                        { $ref: '#/components/schemas/ConfirmEmailChangeResponse' },
                        { ok: true, email: 'new@example.com', message: 'Email updated.' }
                    ),
                    400: errorResponse('Invalid or expired email change token'),
                    409: errorResponse('Email is already registered'),
                    429: errorResponse('Too many attempts'),
                },
            },
        },

        '/auth/verifyIdentity': {
            post: {
                tags: ['Auth'],
                summary: 'Complete FaceID / identity verification',
                description: [
                    'Called after the client-side FaceID check succeeds (survey or profile settings).',
                    'Sets `isVerified=true` and `identityVerifiedAt`. Status is also returned on `GET /auth/me`',
                    'and on `POST /feed/getUser` for the blue-! settings badge.',
                ].join(' '),
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/VerifyIdentityRequest' },
                        },
                    },
                },
                responses: {
                    200: json(
                        { $ref: '#/components/schemas/VerifyIdentityResponse' },
                        {
                            ok: true,
                            isVerified: true,
                            verificationStatus: 'complete',
                            message: 'Identity verified.',
                        }
                    ),
                    400: errorResponse('success must be true'),
                    401: errorResponse('Missing or invalid access token'),
                    429: errorResponse('Too many attempts'),
                },
            },
        },
        '/feed/getUser': {
            post: {
                tags: ['Feed'],
                summary: 'Load a user and their images',
                description: 'Looks up `id` when provided, otherwise the authenticated user. Password is omitted.',
                security: bearerOrCookie,
                requestBody: {
                    required: false,
                    content: {
                        'application/json': {
                            schema: {
                                type: 'object',
                                properties: { id: objectId },
                            },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/GetUserResponse' }),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/locations/neighborhoods': {
            get: {
                tags: ['Locations'],
                summary: 'Neighborhood options (Los Angeles and New York)',
                description:
                    'Returns available neighborhood options from the database. The catalog is auto-seeded on first request and used by onboarding / seed profiles.',
                security: bearerOrCookie,
                responses: {
                    200: json({
                        type: 'object',
                        properties: {
                            neighborhoods: {
                                type: 'array',
                                items: { $ref: '#/components/schemas/Neighborhood' },
                            },
                        },
                    }),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/locations/resolve': {
            get: {
                tags: ['Locations'],
                summary: 'Snap a typed place to the nearest catalog neighborhood',
                description: 'Exact catalog names resolve locally. Other US places are geocoded and snapped to the nearest Los Angeles or New York neighborhood. Places outside those metros return 422.',
                security: bearerOrCookie,
                parameters: [
                    {
                        name: 'q',
                        in: 'query',
                        required: true,
                        schema: { type: 'string' },
                        example: 'Sawtelle',
                    },
                ],
                responses: {
                    200: json({
                        type: 'object',
                        properties: {
                            neighborhood: { $ref: '#/components/schemas/Neighborhood' },
                            matchedBy: { type: 'string', enum: ['catalog', 'nearest'] },
                            miles: { type: 'number' },
                        },
                    }),
                    400: errorResponse('Enter a neighborhood or area'),
                    401: errorResponse('Missing or invalid access token'),
                    422: errorResponse('PadPal is only available in Los Angeles and New York right now.'),
                },
            },
        },
        '/feed': {
            post: {
                tags: ['Feed'],
                summary: 'Ranked roommate feed',
                description: [
                    'Returns candidates within 10.5 miles who match the current user\'s preferences and whose own gender, age and move-in preferences accept the current user back. Smoking or pet Yes/No clashes and far-apart budgets are excluded. Candidates already swiped or blocked are excluded.',
                    'Score is compatibility from 0 to 100 (budget, move-in, location, cleanliness, guests, hobbies, smoking, pets, lease), plus small bonuses for people who already liked you, recent activity and new members. Ties break by most recently active.',
                    'Results are cached in Redis and ordered by compatibility score.',
                    'Request body is ignored.',
                ].join(' '),
                security: bearerOrCookie,
                responses: {
                    200: json({ $ref: '#/components/schemas/FeedResponse' }),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/match/saveMatch': {
            post: {
                tags: ['Match'],
                summary: 'Save a swipe',
                description: '`from` is always the authenticated user. A positive swipe that is already mutual emits `match_created` to both users and clears their chat caches. The feed cache for the swiper is cleared.',
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/SaveMatchRequest' },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/SaveMatchResponse' }),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/match/getMatch': {
            post: {
                tags: ['Match'],
                summary: 'Check whether the current user has positively swiped on someone',
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/MatchTargetRequest' },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/MatchFlagResponse' }),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/match/unmatch': {
            post: {
                tags: ['Match'],
                summary: 'Set the current user\'s swipe to not a match',
                description: 'Clears the current user\'s feed cache. Always responds with `{ isAMatch: false }`.',
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/MatchTargetRequest' },
                        },
                    },
                },
                responses: {
                    200: json(
                        { $ref: '#/components/schemas/MatchFlagResponse' },
                        { isAMatch: false }
                    ),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/chat/getChats': {
            post: {
                tags: ['Chat'],
                summary: 'List mutual matches and recent messages',
                description: 'Mutual matches are users both sides have positively swiped. Each conversation includes the newest messages, newest first. Cached in Redis per user and limit.',
                security: bearerOrCookie,
                requestBody: {
                    required: false,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/ChatLimitRequest' },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/ChatsResponse' }),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/chat/getMessages': {
            post: {
                tags: ['Chat'],
                summary: 'Page messages with one mutual match',
                description: 'Messages are newest first. Pass `before` (ISO date) to load older pages.',
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/GetMessagesRequest' },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/MessagesPageResponse' }),
                    400: errorResponse('partnerId is required'),
                    401: errorResponse('Missing or invalid access token'),
                    403: errorResponse('Not a mutual match'),
                },
            },
        },
        '/chat/sendMessage': {
            post: {
                tags: ['Chat'],
                summary: 'Send a chat message',
                description: '`from` is the authenticated user. The saved message is emitted as `new_message` to the recipient, and both users\' chat caches are cleared.',
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/SendMessageRequest' },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/ChatMessage' }),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/images/presignUpload': {
            post: {
                tags: ['Images'],
                summary: 'Presign an S3 upload',
                description: 'Returns a PUT URL that expires in 300 seconds. Prefer `POST /images/upload` for browser clients (avoids S3 CORS). Legacy path: upload with the same Content-Type, then save `imageUrl` via `PATCH /auth/profile` (`images` desired-set), `/images/addImages`, or a listing `photos` array.',
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/PresignRequest' },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/PresignResponse' }),
                    400: errorResponse('Missing or unsupported content type'),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/images/upload': {
            post: {
                tags: ['Images'],
                summary: 'Upload a profile image (multipart)',
                description: 'Accepts multipart field `file` (JPEG/PNG/WebP, max 5MB). Stores via Vercel Blob when `BLOB_READ_WRITE_TOKEN` is set, otherwise S3 PutObject. Returns `imageUrl` to pass into `PATCH /auth/profile` (`images`) or `/images/addImages`.',
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'multipart/form-data': {
                            schema: {
                                type: 'object',
                                required: ['file'],
                                properties: {
                                    file: { type: 'string', format: 'binary' },
                                },
                            },
                        },
                    },
                },
                responses: {
                    200: json({
                        type: 'object',
                        required: ['imageUrl'],
                        properties: {
                            imageUrl: { type: 'string', format: 'uri' },
                            key: { type: 'string' },
                        },
                    }),
                    400: errorResponse('Missing file or unsupported content type'),
                    401: errorResponse('Missing or invalid access token'),
                    413: errorResponse('Image must be 5MB or smaller'),
                },
            },
        },
        '/images/addImages': {
            post: {
                tags: ['Images'],
                summary: 'Save profile image URLs',
                description: 'Each URL must already live in the configured bucket. Data URLs are rejected.',
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/AddImagesRequest' },
                        },
                    },
                },
                responses: {
                    200: json(
                        { $ref: '#/components/schemas/SuccessResponse' },
                        { success: true }
                    ),
                    400: errorResponse('Invalid image list or URL'),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/images/deleteImage': {
            post: {
                tags: ['Images'],
                summary: 'Delete one profile image',
                description: 'Deletes the S3 object and the image document. The key must belong to the authenticated user.',
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/DeleteImageRequest' },
                        },
                    },
                },
                responses: {
                    200: json(
                        { $ref: '#/components/schemas/SuccessResponse' },
                        { success: true }
                    ),
                    400: errorResponse('Missing or disallowed image URL'),
                    401: errorResponse('Missing or invalid access token'),
                    403: errorResponse('Image is not owned by the current user'),
                },
            },
        },
        '/images/reorder': {
            post: {
                tags: ['Images'],
                summary: 'Reorder profile photos',
                description: [
                    'Persists display order without deleting S3 objects.',
                    'Send either `imageIds` or `images` (URLs) containing every owned photo exactly once.',
                    '`POST /feed/getUser`, feed image maps, and chat `pfp` (first image) respect `order`.',
                ].join(' '),
                security: bearerOrCookie,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/ReorderImagesRequest' },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/ReorderImagesResponse' }),
                    400: errorResponse('Must include every owned image exactly once'),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/images/deleteImages': {
            post: {
                tags: ['Images'],
                summary: 'Delete every profile image for the current user',
                description: 'No request body. Removes S3 objects and image documents owned by the authenticated user.',
                security: bearerOrCookie,
                responses: {
                    200: json(
                        { $ref: '#/components/schemas/SuccessResponse' },
                        { success: true }
                    ),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/listings': {
            post: {
                tags: ['Listings'],
                summary: 'Create a draft listing',
                description: 'The listing is created as `draft` and owned by the authenticated user. `address` is stored normalized as `addressNormalized`. Photo URLs must be objects uploaded by the creator.',
                security: bearerOrCookie,
                requestBody: {
                    required: false,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/ListingWriteRequest' },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/ListingResponse' }),
                    400: errorResponse('Validation failed or photo URL rejected'),
                    401: errorResponse('Missing or invalid access token'),
                },
            },
        },
        '/listings/{listingId}': {
            put: {
                tags: ['Listings'],
                summary: 'Update a listing',
                description: 'Caller must be the creator or an accepted tenant. Archived listings cannot be edited. At least one field is required. Photos must belong to an accepted member.',
                security: bearerOrCookie,
                parameters: [
                    { $ref: '#/components/parameters/listingId' },
                ],
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/ListingWriteRequest' },
                        },
                    },
                },
                responses: {
                    200: json({ $ref: '#/components/schemas/ListingResponse' }),
                    400: errorResponse('Validation failed, archived listing, or invalid photos'),
                    401: errorResponse('Missing or invalid access token'),
                    403: errorResponse('Not a listing member'),
                    404: errorResponse('Listing not found'),
                },
            },
        },
        '/listings/{listingId}/publish': {
            post: {
                tags: ['Listings'],
                summary: 'Publish a draft listing',
                description: [
                    'Only drafts can be published.',
                    'Required before going live: address, city, neighborhood, bed, bath, rent, moveInDate, at least one photo, and at least one accepted roommate besides the creator.',
                    'A second live listing at the same normalized address is rejected.',
                ].join(' '),
                security: bearerOrCookie,
                parameters: [
                    { $ref: '#/components/parameters/listingId' },
                ],
                responses: {
                    200: json({ $ref: '#/components/schemas/ListingResponse' }),
                    400: errorResponse('Listing is not a complete draft'),
                    401: errorResponse('Missing or invalid access token'),
                    403: errorResponse('Not a listing member'),
                    404: errorResponse('Listing not found'),
                    409: errorResponse('A live listing already exists for this address'),
                },
            },
        },
        '/listings/{listingId}/archive': {
            post: {
                tags: ['Listings'],
                summary: 'Archive a listing',
                security: bearerOrCookie,
                parameters: [
                    { $ref: '#/components/parameters/listingId' },
                ],
                responses: {
                    200: json({ $ref: '#/components/schemas/ListingResponse' }),
                    400: errorResponse('Listing is already archived'),
                    401: errorResponse('Missing or invalid access token'),
                    403: errorResponse('Not a listing member'),
                    404: errorResponse('Listing not found'),
                },
            },
        },
    },
    components: {
        securitySchemes: {
            bearerAuth: {
                type: 'http',
                scheme: 'bearer',
                bearerFormat: 'JWT',
                description: 'Access token. Same value as the `accessToken` cookie.',
            },
            accessTokenCookie: {
                type: 'apiKey',
                in: 'cookie',
                name: 'accessToken',
            },
            refreshTokenCookie: {
                type: 'apiKey',
                in: 'cookie',
                name: 'refreshToken',
            },
        },
        parameters: {
            listingId: {
                name: 'listingId',
                in: 'path',
                required: true,
                schema: objectId,
            },
        },
        schemas: {
            ErrorResponse: {
                type: 'object',
                required: ['error'],
                properties: {
                    error: {
                        type: 'object',
                        required: ['status', 'message'],
                        properties: {
                            status: { type: 'integer', example: 400 },
                            message: { type: 'string' },
                        },
                    },
                },
            },
            OkResponse: {
                type: 'object',
                properties: { ok: { type: 'boolean', example: true } },
            },
            MessageOkResponse: {
                type: 'object',
                properties: {
                    ok: { type: 'boolean', example: true },
                    message: { type: 'string' },
                },
            },
            ChangePasswordRequest: {
                type: 'object',
                required: ['currentPassword', 'newPassword'],
                properties: {
                    currentPassword: { type: 'string', minLength: 4 },
                    newPassword: { type: 'string', minLength: 4 },
                },
            },
            DeleteAccountRequest: {
                type: 'object',
                properties: {
                    password: {
                        type: 'string',
                        minLength: 4,
                        description: 'Optional re-confirmation of the current password',
                    },
                    confirm: { type: 'boolean' },
                },
            },
            ChangeEmailRequest: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                    email: { type: 'string', format: 'email' },
                    password: { type: 'string', minLength: 4 },
                },
            },
            ChangeEmailResponse: {
                type: 'object',
                properties: {
                    ok: { type: 'boolean' },
                    pendingEmail: { type: 'string', format: 'email' },
                    message: { type: 'string' },
                    mock: { type: 'boolean' },
                    confirmToken: {
                        type: 'string',
                        description: 'Only returned in mock/test when SMTP is not configured',
                    },
                },
            },
            ConfirmEmailChangeRequest: {
                type: 'object',
                required: ['token'],
                properties: {
                    token: { type: 'string', minLength: 16 },
                },
            },
            ConfirmEmailChangeResponse: {
                type: 'object',
                properties: {
                    ok: { type: 'boolean' },
                    email: { type: 'string', format: 'email' },
                    message: { type: 'string' },
                },
            },
            SuccessResponse: {
                type: 'object',
                properties: { success: { type: 'boolean', example: true } },
            },
            Range: {
                type: 'object',
                properties: {
                    min: { type: 'number' },
                    max: { type: 'number' },
                },
            },
            RegisterRequest: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                    email: { type: 'string', format: 'email' },
                    password: { type: 'string', minLength: 4 },
                    phone: { type: 'string' },
                    name: { type: 'string' },
                },
            },
            RegisterResponse: {
                type: 'object',
                properties: { id: objectId },
            },
            LoginRequest: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                    email: { type: 'string', format: 'email' },
                    password: { type: 'string', minLength: 4 },
                },
            },
            LoginResponse: {
                type: 'object',
                properties: {
                    gender: { type: 'string', nullable: true },
                    id: objectId,
                    isOnboarded: { type: 'boolean' },
                },
            },
            MeUser: {
                type: 'object',
                properties: {
                    id: objectId,
                    email: { type: 'string', format: 'email' },
                    pendingEmail: {
                        type: 'string',
                        format: 'email',
                        nullable: true,
                        description: 'Set while an email change confirmation is outstanding',
                    },
                    username: { type: 'string' },
                    phone: { type: 'string' },
                    phoneVerifiedAt: { type: 'string', format: 'date-time', nullable: true },
                    name: { type: 'string' },
                    gender: { type: 'string' },
                    genderPreferences: {
                        type: 'array',
                        items: { type: 'string' },
                        example: ['Women'],
                    },
                    agePreferences: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/Range' },
                    },
                    city: { type: 'array', items: { type: 'string' }, example: ['Los Angeles'] },
                    neighborhoodId: { type: 'string', example: 'santa-monica' },
                    neighborhood: { type: 'string', example: 'Santa Monica' },
                    roomsMode: { type: 'string', enum: ['vacancy', 'fill'], nullable: true },
                    lastActiveAt: { type: 'string', format: 'date-time' },
                    isOnboarded: { type: 'boolean' },
                    isVerified: {
                        type: 'boolean',
                        description: 'True after FaceID / identity verification completes',
                    },
                    verifiedOnly: {
                        type: 'boolean',
                        description: 'When true, the feed only includes people with isVerified',
                    },
                    identityVerifiedAt: {
                        type: 'string',
                        format: 'date-time',
                        nullable: true,
                    },
                    verificationStatus: {
                        type: 'string',
                        enum: ['incomplete', 'complete'],
                        description: 'Convenience field for the settings blue-! badge',
                    },
                    instagram: { type: 'string', example: 'https://instagram.com/demo.padpal' },
                    twitter: { type: 'string', example: 'https://x.com/demo_padpal' },
                    tiktok: { type: 'string', example: 'https://www.tiktok.com/@demo.padpal' },
                    prompts: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/PromptAnswer' },
                    },
                },
            },

            VerifyIdentityRequest: {
                type: 'object',
                required: ['success'],
                properties: {
                    success: {
                        type: 'boolean',
                        enum: [true],
                        description: 'Must be true after client FaceID match succeeds',
                    },
                    source: {
                        type: 'string',
                        enum: ['settings', 'survey', 'faceid'],
                        default: 'settings',
                    },
                },
            },
            VerifyIdentityResponse: {
                type: 'object',
                properties: {
                    ok: { type: 'boolean' },
                    isVerified: { type: 'boolean' },
                    identityVerifiedAt: { type: 'string', format: 'date-time', nullable: true },
                    verificationStatus: { type: 'string', enum: ['incomplete', 'complete'] },
                    source: { type: 'string' },
                    message: { type: 'string' },
                },
            },
            MeResponse: {
                type: 'object',
                properties: {
                    user: { $ref: '#/components/schemas/MeUser' },
                },
            },
            PromptCatalogEntry: {
                type: 'object',
                required: ['id', 'prompt', 'emoji', 'required'],
                properties: {
                    id: { type: 'string', example: 'hear-me-out' },
                    prompt: { type: 'string', example: 'My biggest hear me out...' },
                    emoji: { type: 'string', example: '🌶️' },
                    required: { type: 'boolean' },
                },
            },
            PromptAnswer: {
                type: 'object',
                required: ['prompt', 'answer'],
                properties: {
                    id: { type: 'string', example: 'hear-me-out' },
                    prompt: { type: 'string', example: 'My biggest hear me out...' },
                    emoji: { type: 'string', example: '🌶️' },
                    answer: {
                        type: 'string',
                        example: 'peppa pig and i will not be explaining any further ✋.',
                    },
                },
            },
            PromptCatalogResponse: {
                type: 'object',
                properties: {
                    prompts: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/PromptCatalogEntry' },
                    },
                    requiredPromptId: { type: 'string', example: 'hear-me-out' },
                },
            },
            Neighborhood: {
                type: 'object',
                properties: {
                    id: { type: 'string', example: 'santa-monica' },
                    name: { type: 'string', example: 'Santa Monica' },
                    metro: { type: 'string', enum: ['los-angeles', 'new-york'] },
                    city: { type: 'string', example: 'Los Angeles' },
                    lat: { type: 'number' },
                    lng: { type: 'number' },
                },
            },
            SurveyRequest: {
                type: 'object',
                minProperties: 1,
                properties: {
                    username: {
                        type: 'string',
                        description: '3-30 letters, numbers, or underscores. A leading @ is allowed and stripped.',
                        example: 'keila_la',
                    },
                    phone: { type: 'string', minLength: 7 },
                    name: { type: 'string' },
                    age: { type: 'string', description: 'Date of birth', example: '10/03/2000' },
                    gender: { type: 'string', example: 'Woman' },
                    genderPreferences: {
                        type: 'array',
                        items: { type: 'string' },
                        example: ['Men', 'Women'],
                    },
                    agePreferences: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/Range' },
                    },
                    budget: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/Range' },
                    },
                    city: { type: 'array', items: { type: 'string' }, example: ['Los Angeles'] },
                    neighborhoodId: {
                        type: 'string',
                        description: 'Catalog id. When set, city, neighborhood, metro, and location are taken from the catalog.',
                        example: 'santa-monica',
                    },
                    roomsMode: { type: 'string', enum: ['vacancy', 'fill'], nullable: true },
                    cleanlinessPreferences: { type: 'string' },
                    guestPreferences: { type: 'string' },
                    leaseType: { type: 'array', items: { type: 'string' } },
                    petPreferences: { type: 'string' },
                    smokerPreferences: { type: 'string' },
                    bio: { type: 'string' },
                    expectedMoveOut: { type: 'string', description: 'Preferred move-in date (date or date-time string)' },
                    moveInFlexibilityMonths: {
                        type: 'integer',
                        minimum: 0,
                        maximum: 12,
                        description: '± months around preferred move-in date for feed matching (KAN-125).',
                    },
                    verifiedOnly: {
                        type: 'boolean',
                        description: 'When true, the feed only includes identity-verified people.',
                    },
                    hobbies: { type: 'array', items: { type: 'string' } },
                    instagram: {
                        type: 'string',
                        maxLength: 300,
                        description: 'Instagram profile URL (empty string clears).',
                        example: 'https://instagram.com/demo.padpal',
                    },
                    twitter: {
                        type: 'string',
                        maxLength: 300,
                        description: 'X/Twitter profile URL (empty string clears).',
                        example: 'https://x.com/demo_padpal',
                    },
                    tiktok: {
                        type: 'string',
                        maxLength: 300,
                        description: 'TikTok profile URL (empty string clears).',
                        example: 'https://www.tiktok.com/@demo.padpal',
                    },
                    prompts: {
                        type: 'array',
                        maxItems: 5,
                        items: { $ref: '#/components/schemas/PromptAnswer' },
                        description:
                            'Answers must match GET /auth/prompt-catalog. Required signup prompt must be present before isOnboarded can become true.',
                    },
                },
            },
            UpdateResult: {
                type: 'object',
                properties: {
                    acknowledged: { type: 'boolean' },
                    matchedCount: { type: 'integer' },
                    modifiedCount: { type: 'integer' },
                    upsertedCount: { type: 'integer' },
                    upsertedId: { nullable: true },
                },
            },
            SurveyResponse: {
                type: 'object',
                properties: {
                    updated: { $ref: '#/components/schemas/UpdateResult' },
                    isOnboarded: { type: 'boolean' },
                },
            },
            ProfilePatchRequest: {
                allOf: [
                    { $ref: '#/components/schemas/SurveyRequest' },
                    {
                        type: 'object',
                        properties: {
                            images: {
                                type: 'array',
                                description:
                                    'Desired-set of public S3 profile image URLs. Omit to leave photos unchanged; empty array clears all tracked photos.',
                                items: { type: 'string', format: 'uri' },
                            },
                            pinterestBoardUrl: {
                                type: 'string',
                                nullable: true,
                                maxLength: 500,
                                description:
                                    'Public Pinterest board link (pinterest.com or pin.it). Empty string or null removes the saved board. The server fetches and stores the latest 5 pins.',
                                example: 'https://www.pinterest.com/you/mood-board/',
                            },
                        },
                    },
                ],
            },
            ProfileImageRef: {
                type: 'object',
                properties: {
                    image: { type: 'string', format: 'uri' },
                    order: { type: 'integer', minimum: 0, description: '0-based display order; first image is the PFP' },
                },
            },
            ProfilePatchResponse: {
                type: 'object',
                properties: {
                    updated: { $ref: '#/components/schemas/UpdateResult' },
                    isOnboarded: { type: 'boolean' },
                    user: { $ref: '#/components/schemas/User' },
                    images: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/ProfileImageRef' },
                    },
                },
            },
            User: {
                type: 'object',
                description: 'Mongoose user document. `/feed/getUser` omits password. The ranked feed aggregate currently includes it.',
                properties: {
                    _id: objectId,
                    email: { type: 'string', format: 'email' },
                    password: { type: 'string' },
                    phone: { type: 'string' },
                    username: { type: 'string' },
                    roomsMode: { type: 'string', enum: ['vacancy', 'fill'] },
                    lastActiveAt: { type: 'string', format: 'date-time' },
                    name: { type: 'string' },
                    age: { type: 'string', format: 'date-time', description: 'Date of birth' },
                    agePreferences: { type: 'array', items: { $ref: '#/components/schemas/Range' } },
                    genderPreferences: { type: 'array', items: { type: 'string' } },
                    cleanlinessPreferences: { type: 'string' },
                    petPreferences: { type: 'string' },
                    smokerPreferences: { type: 'string' },
                    guestPreferences: { type: 'string' },
                    budget: { type: 'array', items: { $ref: '#/components/schemas/Range' } },
                    city: { type: 'array', items: { type: 'string' } },
                    neighborhoodId: { type: 'string', example: 'santa-monica' },
                    neighborhood: { type: 'string', example: 'Santa Monica' },
                    metro: { type: 'string', enum: ['los-angeles', 'new-york'] },
                    location: {
                        type: 'object',
                        properties: {
                            type: { type: 'string', enum: ['Point'] },
                            coordinates: {
                                type: 'array',
                                items: { type: 'number' },
                                description: '[longitude, latitude]',
                            },
                        },
                    },
                    gender: { type: 'string' },
                    leaseType: { type: 'array', items: { type: 'string' } },
                    bio: { type: 'string' },
                    expectedMoveOut: { type: 'string', format: 'date-time' },
                    hobbies: { type: 'array', items: { type: 'string' } },
                    pinterestBoard: {
                        type: 'object',
                        nullable: true,
                        description: 'Optional public Pinterest board and its latest pins.',
                        properties: {
                            url: { type: 'string', format: 'uri' },
                            name: { type: 'string' },
                            owner: { type: 'string' },
                            fetchedAt: { type: 'string', format: 'date-time' },
                            pins: {
                                type: 'array',
                                maxItems: 10,
                                items: {
                                    type: 'object',
                                    properties: {
                                        id: { type: 'string' },
                                        imageUrl: { type: 'string', format: 'uri' },
                                        link: { type: 'string', format: 'uri' },
                                        description: { type: 'string' },
                                    },
                                },
                            },
                        },
                    },
                    isOnboarded: { type: 'boolean' },
                },
            },
            Image: {
                type: 'object',
                properties: {
                    _id: objectId,
                    owner: objectId,
                    image: { type: 'string', format: 'uri' },
                    order: {
                        type: 'integer',
                        minimum: 0,
                        description: 'Display order; 0 is primary / chat pfp. Set by PATCH /auth/profile desired-set, /images/addImages, or /images/reorder.',
                    },
                },
            },
            ReorderImagesRequest: {
                type: 'object',
                properties: {
                    imageIds: {
                        type: 'array',
                        minItems: 1,
                        items: objectId,
                    },
                    images: {
                        type: 'array',
                        minItems: 1,
                        items: { type: 'string', format: 'uri' },
                    },
                },
            },
            ReorderImagesResponse: {
                type: 'object',
                properties: {
                    success: { type: 'boolean' },
                    images: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/Image' },
                    },
                },
            },
            GetUserResponse: {
                type: 'object',
                properties: {
                    user: { $ref: '#/components/schemas/User' },
                    images: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/Image' },
                    },
                },
            },
            FeedResponse: {
                type: 'object',
                properties: {
                    compatibleUsers: {
                        type: 'object',
                        additionalProperties: { $ref: '#/components/schemas/User' },
                        description: 'Keyed by email',
                    },
                    scoring: {
                        type: 'array',
                        description: 'Pairs of [email, score], highest score first',
                        items: {
                            type: 'array',
                            minItems: 2,
                            maxItems: 2,
                            items: {},
                        },
                    },
                    images: {
                        type: 'object',
                        additionalProperties: {
                            type: 'array',
                            items: { $ref: '#/components/schemas/Image' },
                        },
                        description: 'Keyed by email',
                    },
                },
            },
            SaveMatchRequest: {
                type: 'object',
                required: ['to', 'isAMatch'],
                properties: {
                    to: objectId,
                    isAMatch: { type: 'boolean' },
                },
            },
            Match: {
                type: 'object',
                properties: {
                    _id: objectId,
                    from: objectId,
                    to: objectId,
                    isAMatch: { type: 'boolean' },
                },
            },
            SaveMatchResponse: {
                type: 'object',
                properties: {
                    savedMatch: { $ref: '#/components/schemas/Match' },
                },
            },
            MatchTargetRequest: {
                type: 'object',
                required: ['to'],
                properties: { to: objectId },
            },
            MatchFlagResponse: {
                type: 'object',
                properties: { isAMatch: { type: 'boolean' } },
            },
            ChatLimitRequest: {
                type: 'object',
                properties: {
                    limit: {
                        type: 'integer',
                        minimum: 1,
                        maximum: 100,
                        default: 25,
                        description: 'Messages per conversation. Defaults to 25 and is capped at 100.',
                    },
                },
            },
            ChatMessage: {
                type: 'object',
                properties: {
                    _id: objectId,
                    message: { type: 'string' },
                    from: objectId,
                    to: objectId,
                    date: { type: 'string', format: 'date-time' },
                },
            },
            ChatThread: {
                type: 'object',
                properties: {
                    name: { type: 'string' },
                    id: objectId,
                    pfp: { type: 'string', description: 'First profile image URL' },
                    sortedMessages: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/ChatMessage' },
                    },
                    hasMore: { type: 'boolean' },
                },
            },
            ChatsResponse: {
                type: 'object',
                properties: {
                    messages: {
                        type: 'object',
                        description: 'Keyed by the other user\'s id',
                        additionalProperties: { $ref: '#/components/schemas/ChatThread' },
                    },
                },
            },
            GetMessagesRequest: {
                type: 'object',
                required: ['partnerId'],
                properties: {
                    partnerId: objectId,
                    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
                    before: {
                        type: 'string',
                        format: 'date-time',
                        description: 'Return messages older than this timestamp',
                    },
                },
            },
            MessagesPageResponse: {
                type: 'object',
                properties: {
                    messages: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/ChatMessage' },
                    },
                    hasMore: { type: 'boolean' },
                },
            },
            SendMessageRequest: {
                type: 'object',
                required: ['message', 'to'],
                properties: {
                    message: { type: 'string' },
                    to: objectId,
                    date: { type: 'string', format: 'date-time' },
                },
            },
            PresignRequest: {
                type: 'object',
                required: ['contentType'],
                properties: {
                    contentType: {
                        type: 'string',
                        enum: ['image/jpeg', 'image/png', 'image/webp'],
                    },
                },
            },
            PresignResponse: {
                type: 'object',
                properties: {
                    uploadUrl: { type: 'string', format: 'uri' },
                    imageUrl: { type: 'string', format: 'uri' },
                    key: { type: 'string', example: 'profiles/USER_ID/UUID.jpg' },
                },
            },
            AddImagesRequest: {
                type: 'object',
                required: ['images'],
                properties: {
                    images: {
                        type: 'array',
                        minItems: 1,
                        items: { type: 'string', format: 'uri' },
                    },
                },
            },
            DeleteImageRequest: {
                type: 'object',
                required: ['imageUrl'],
                properties: {
                    imageUrl: { type: 'string', format: 'uri' },
                },
            },
            ListingWriteRequest: {
                type: 'object',
                properties: {
                    address: { type: 'string', description: 'Stored as addressNormalized' },
                    neighborhood: { type: 'string' },
                    city: { type: 'string' },
                    bed: { type: 'number', minimum: 0 },
                    bath: { type: 'number', minimum: 0 },
                    rent: { type: 'number', minimum: 0 },
                    moveInDate: { type: 'string', description: 'Date or date-time string' },
                    leaseType: { type: 'string' },
                    about: { type: 'string' },
                    photos: { type: 'array', items: { type: 'string', format: 'uri' } },
                },
            },
            ListingTenant: {
                type: 'object',
                properties: {
                    userId: objectId,
                    status: { type: 'string', enum: ['pending', 'accepted'] },
                    joinedAt: { type: 'string', format: 'date-time' },
                },
            },
            Listing: {
                type: 'object',
                properties: {
                    _id: objectId,
                    addressNormalized: { type: 'string' },
                    neighborhood: { type: 'string' },
                    city: { type: 'string' },
                    bed: { type: 'number' },
                    bath: { type: 'number' },
                    rent: { type: 'number' },
                    moveInDate: { type: 'string', format: 'date-time' },
                    leaseType: { type: 'string' },
                    about: { type: 'string' },
                    photos: { type: 'array', items: { type: 'string' } },
                    status: { type: 'string', enum: ['draft', 'live', 'archived'] },
                    createdBy: objectId,
                    tenants: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/ListingTenant' },
                    },
                    createdAt: { type: 'string', format: 'date-time' },
                    updatedAt: { type: 'string', format: 'date-time' },
                },
            },
            ListingResponse: {
                type: 'object',
                properties: {
                    listing: { $ref: '#/components/schemas/Listing' },
                },
            },
        },
    },
}

module.exports = spec
