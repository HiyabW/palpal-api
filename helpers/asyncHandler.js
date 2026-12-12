/**
 * @fileoverview Express wrapper that forwards async handler rejections to the error middleware.
 */

/**
 * Wraps an async route handler so a rejected promise reaches `next(err)`.
 * @param fn - Async Express handler.
 * @returns An Express handler.
 */
const asyncHandler = (fn) => (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next)
}

module.exports = asyncHandler
