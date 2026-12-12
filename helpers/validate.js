/**
 * @fileoverview Express middleware factory that validates `req.body` against a Joi schema.
 */

const createError = require('http-errors')

/**
 * Creates middleware that validates and replaces `req.body`, or responds 400 with every error.
 * @param schema - Joi schema.
 * @param options - Extra Joi validation options.
 * @returns Express middleware.
 */
const validate = (schema, options = {}) => (req, res, next) => {
    const { error, value } = schema.validate(req.body, {
        abortEarly: false,
        ...options,
    })

    if (error) {
        const message = error.details.map((detail) => detail.message).join(', ')
        return next(createError.BadRequest(message))
    }

    req.body = value
    next()
}

module.exports = validate
