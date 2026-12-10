const test = require('node:test')
const assert = require('node:assert/strict')
const createError = require('http-errors')
const { normalizeError, errorHandler } = require('../helpers/errors')
const { isObjectId, toObjectId } = require('../helpers/objectId')
const logger = require('../helpers/logger')

function mockRes() {
    return {
        headersSent: false,
        statusCode: 0,
        body: null,
        status(code) {
            this.statusCode = code
            return this
        },
        json(body) {
            this.body = body
            return this
        },
    }
}

function mockReq() {
    return {
        id: 'req-1',
        method: 'POST',
        originalUrl: '/feed',
        log: {
            error() {},
            warn() {},
        },
    }
}

test('normalizeError maps mongoose and body-parser failures', () => {
    const validation = new Error('validation failed')
    validation.name = 'ValidationError'
    validation.errors = {
        email: { message: 'email is required' },
        name: { message: 'name is required' },
    }
    assert.equal(normalizeError(validation).status, 400)
    assert.match(normalizeError(validation).message, /email is required/)

    const cast = new Error('Cast to ObjectId failed')
    cast.name = 'CastError'
    assert.equal(normalizeError(cast).status, 400)
    assert.equal(normalizeError(cast).message, 'Invalid id')

    const bson = new Error('bad hex')
    bson.name = 'BSONError'
    assert.equal(normalizeError(bson).status, 400)

    const duplicate = new Error('E11000 duplicate key')
    duplicate.code = 11000
    assert.equal(normalizeError(duplicate).status, 409)

    const offline = new Error('getaddrinfo')
    offline.name = 'MongoServerSelectionError'
    assert.equal(normalizeError(offline).status, 503)

    const invalidJson = new SyntaxError('Unexpected token')
    invalidJson.status = 400
    invalidJson.type = 'entity.parse.failed'
    assert.equal(normalizeError(invalidJson).status, 400)
    assert.equal(normalizeError(invalidJson).message, 'Invalid JSON')

    const tooLarge = new Error('too large')
    tooLarge.type = 'entity.too.large'
    assert.equal(normalizeError(tooLarge).status, 413)

    const conflict = createError.Conflict('Username is already taken')
    assert.equal(normalizeError(conflict), conflict)

    assert.equal(normalizeError(null).status, 500)
    assert.equal(normalizeError('nope').status, 500)
})

test('errorHandler hides 500 details and keeps 4xx messages', () => {
    const serverError = new Error('mongo uri leaked')
    const res = mockRes()
    errorHandler(serverError, mockReq(), res, () => {})
    assert.equal(res.statusCode, 500)
    assert.equal(res.body.error.message, 'Internal server error')
    assert.equal(res.body.error.requestId, 'req-1')
    assert.equal(JSON.stringify(res.body).includes('mongo uri'), false)

    const clientError = createError.BadRequest('Invalid id')
    const res2 = mockRes()
    errorHandler(clientError, mockReq(), res2, () => {})
    assert.equal(res2.statusCode, 400)
    assert.equal(res2.body.error.message, 'Invalid id')
    assert.equal(res2.body.error.requestId, 'req-1')
})

test('object ids reject malformed values', () => {
    assert.equal(isObjectId('673eed0fd24e7b1c05d6616e'), true)
    assert.equal(isObjectId('673eed0fd24e7b1c05d6616'), false)
    assert.equal(isObjectId(undefined), false)
    const id = toObjectId('673eed0fd24e7b1c05d6616e')
    assert.equal(String(id), '673eed0fd24e7b1c05d6616e')
    assert.throws(() => toObjectId('not-an-id'), (err) => err.status === 400)
})

test('logger redacts secrets and writes JSON in production', () => {
    const previousEnv = process.env.NODE_ENV
    const previousLevel = process.env.LOG_LEVEL
    process.env.NODE_ENV = 'production'
    process.env.LOG_LEVEL = 'info'

    const lines = []
    const original = console.log
    console.log = (line) => lines.push(line)

    try {
        logger.info({
            userId: 'abc',
            password: 'secret',
            nested: { authorization: 'Bearer token', email: 'a@b.c' },
        }, 'login attempt')
    } finally {
        console.log = original
        if (previousEnv === undefined) delete process.env.NODE_ENV
        else process.env.NODE_ENV = previousEnv
        if (previousLevel === undefined) delete process.env.LOG_LEVEL
        else process.env.LOG_LEVEL = previousLevel
    }

    assert.equal(lines.length, 1)
    const entry = JSON.parse(lines[0])
    assert.equal(entry.msg, 'login attempt')
    assert.equal(entry.userId, 'abc')
    assert.equal(entry.password, '[redacted]')
    assert.equal(entry.nested.authorization, '[redacted]')
    assert.equal(entry.nested.email, 'a@b.c')
    assert.equal(entry.level, 'info')
})
