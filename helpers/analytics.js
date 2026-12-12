/**
 * @fileoverview Server-side product analytics: sends events to PostHog's capture API, keyed by
 * internal user id only, and serves the public project key to clients. Disabled unless
 * POSTHOG_PROJECT_KEY is set. Never pass email, phone, names or message text in properties.
 */

const { waitUntil } = require('@vercel/functions')

const DEFAULT_HOST = 'https://us.i.posthog.com'
const CAPTURE_PATH = '/i/v0/e/'
const CAPTURE_TIMEOUT_MS = 2000
const LIB_NAME = 'padpal-api'
const APP_NAME = 'api'
const ANONYMOUS_SERVER_ID = 'padpal-api'
const STACK_FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/

/**
 * Event names, shared with the PostHog dashboard. Keep them stable: renaming one breaks
 * every saved insight that uses it.
 */
const EVENTS = Object.freeze({
    SIGNED_UP: 'user_signed_up',
    LOGGED_IN: 'user_logged_in',
    ONBOARDING_COMPLETED: 'onboarding_completed',
    SWIPED: 'swiped',
    MATCHED: 'matched',
    MESSAGE_SENT: 'message_sent',
})

/**
 * Reads the PostHog settings from the environment.
 * @returns `{ key, host }`, with key null when analytics is off.
 */
function analyticsSettings() {
    const key = (process.env.POSTHOG_PROJECT_KEY || '').trim() || null
    const host = (process.env.POSTHOG_HOST || '').trim().replace(/\/+$/, '') || DEFAULT_HOST
    return { key, host }
}

/**
 * Public config for clients. The project key is write-only and meant to ship in apps.
 * @returns `{ key, host }` when analytics is on, else `{ key: null, host: null }`.
 */
function publicAnalyticsConfig() {
    const { key, host } = analyticsSettings()
    return key ? { key, host } : { key: null, host: null }
}

/**
 * Builds a PostHog capture payload.
 * @param settings - From {@link analyticsSettings}.
 * @param input - Event input.
 * @param input.distinctId - Internal user id.
 * @param input.event - Event name.
 * @param input.properties - Event properties.
 * @param input.setOnce - Person properties to set only if missing.
 * @param input.set - Person properties to overwrite.
 * @returns The JSON body for the capture endpoint.
 */
function buildPayload(settings, { distinctId, event, properties = {}, setOnce, set }) {
    const props = { ...properties, app: APP_NAME, $lib: LIB_NAME }
    const deployment = process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA
    if (deployment) props.deployment = deployment
    if (setOnce) props.$set_once = setOnce
    if (set) props.$set = set
    return {
        api_key: settings.key,
        event,
        distinct_id: String(distinctId),
        properties: props,
        timestamp: new Date().toISOString(),
    }
}

/**
 * Posts one event to PostHog. Errors are logged, never thrown.
 * @param settings - From {@link analyticsSettings}.
 * @param payload - From {@link buildPayload}.
 * @returns Resolves when the request ends.
 */
async function send(settings, payload) {
    try {
        const response = await fetch(`${settings.host}${CAPTURE_PATH}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(CAPTURE_TIMEOUT_MS),
        })
        if (!response.ok && process.env.NODE_ENV !== 'test') {
            console.warn(`analytics: capture ${payload.event} returned ${response.status}`)
        }
    } catch (err) {
        if (process.env.NODE_ENV !== 'test') {
            console.warn(`analytics: capture ${payload.event} failed: ${err.message}`)
        }
    }
}

/**
 * Records an event without delaying the response. On Vercel the request is kept alive until
 * the send finishes. No-op when analytics is off or the user id is missing.
 * @param input - Event input, see {@link buildPayload}.
 * @param input.distinctId - Internal user id.
 * @param input.event - Event name from {@link EVENTS}.
 * @param input.properties - Event properties (no PII).
 * @param input.setOnce - Person properties to set only if missing.
 * @param input.set - Person properties to overwrite.
 * @returns The pending send, or null when nothing was sent.
 */
function track(input) {
    const settings = analyticsSettings()
    if (!settings.key || !input?.distinctId || !input.event) return null
    const pending = send(settings, buildPayload(settings, input))
    try {
        waitUntil(pending)
    } catch {
        // Outside a Vercel request there is no context to extend; the promise still runs.
    }
    return pending
}

/**
 * Parses a V8 stack trace into PostHog raw frames.
 * @param stack - `err.stack`.
 * @returns Frames, outermost call first, as PostHog expects.
 */
function stackFrames(stack) {
    return String(stack || '')
        .split('\n')
        .map((line) => line.match(STACK_FRAME))
        .filter(Boolean)
        .map(([, fn, filename, lineno, colno]) => ({
            platform: 'node:javascript',
            function: fn || '<anonymous>',
            filename,
            lineno: Number(lineno),
            colno: Number(colno),
            in_app: !filename.includes('node_modules') && !filename.startsWith('node:'),
        }))
        .reverse()
}

/**
 * Reports a server error to PostHog error tracking as an `$exception` event. Only the route
 * pattern is sent, never the raw URL, body, headers or tokens.
 * @param err - The error.
 * @param context - Request context.
 * @param context.userId - Signed-in user id, if any.
 * @param context.route - Route pattern such as `/match/saveMatch`.
 * @param context.method - HTTP method.
 * @param context.status - Response status.
 * @returns The pending send, or null when analytics is off.
 */
function captureException(err, { userId, route, method, status }) {
    return track({
        distinctId: userId || ANONYMOUS_SERVER_ID,
        event: '$exception',
        properties: {
            route,
            method,
            status,
            $process_person_profile: Boolean(userId),
            $exception_list: [
                {
                    type: err?.name || 'Error',
                    value: String(err?.message || err),
                    mechanism: { handled: false, synthetic: false, type: 'express' },
                    stacktrace: { type: 'raw', frames: stackFrames(err?.stack) },
                },
            ],
        },
    })
}

module.exports = {
    EVENTS,
    analyticsSettings,
    captureException,
    publicAnalyticsConfig,
    track,
}
