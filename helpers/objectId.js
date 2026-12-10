const { ObjectId } = require('mongodb')
const createError = require('http-errors')

const OBJECT_ID = /^[a-fA-F0-9]{24}$/

function isObjectId(value) {
    return typeof value === 'string' && OBJECT_ID.test(value)
}

function toObjectId(value, label = 'id') {
    const asString = value == null ? '' : String(value)
    if (!isObjectId(asString)) {
        throw createError.BadRequest(`Invalid ${label}`)
    }
    return ObjectId.createFromHexString(asString)
}

module.exports = {
    isObjectId,
    toObjectId,
}
