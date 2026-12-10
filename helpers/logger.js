const LEVELS = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
}

const REDACTED_KEYS = new Set([
    'password',
    'authorization',
    'cookie',
    'token',
    'accesstoken',
    'refreshtoken',
    'secret',
])

function threshold() {
    const configured = process.env.LOG_LEVEL
    if (configured && LEVELS[configured] != null) return LEVELS[configured]
    return process.env.NODE_ENV === 'production' ? LEVELS.info : LEVELS.debug
}

function redact(value, seen = new WeakSet()) {
    if (value instanceof Error) {
        return {
            name: value.name,
            message: value.message,
            stack: value.stack,
            code: value.code,
            status: value.status || value.statusCode,
        }
    }

    if (!value || typeof value !== 'object') return value
    if (seen.has(value)) return '[circular]'
    seen.add(value)

    if (Array.isArray(value)) {
        return value.map((item) => redact(item, seen))
    }

    const output = {}
    for (const [key, nested] of Object.entries(value)) {
        output[key] = REDACTED_KEYS.has(key.toLowerCase())
            ? '[redacted]'
            : redact(nested, seen)
    }
    return output
}

function write(level, bindings, arg1, arg2) {
    if (LEVELS[level] < threshold()) return

    const fields = typeof arg1 === 'string' ? {} : (arg1 || {})
    const message = typeof arg1 === 'string' ? arg1 : (arg2 || '')
    const context = { ...redact(bindings), ...redact(fields) }
    const entry = {
        time: new Date().toISOString(),
        level,
        service: 'padpal-api',
        ...context,
        msg: message,
    }

    const line = process.env.NODE_ENV === 'production'
        ? JSON.stringify(entry)
        : `${entry.time} ${level.toUpperCase()} ${message}${
            Object.keys(context).length ? ` ${JSON.stringify(context)}` : ''
        }`

    if (level === 'warn' || level === 'error') {
        console.error(line)
    } else {
        console.log(line)
    }
}

function createLogger(bindings = {}) {
    return {
        debug: (arg1, arg2) => write('debug', bindings, arg1, arg2),
        info: (arg1, arg2) => write('info', bindings, arg1, arg2),
        warn: (arg1, arg2) => write('warn', bindings, arg1, arg2),
        error: (arg1, arg2) => write('error', bindings, arg1, arg2),
        child: (extra) => createLogger({ ...bindings, ...extra }),
    }
}

const logger = createLogger()

module.exports = logger
module.exports.createLogger = createLogger
module.exports.redact = redact
