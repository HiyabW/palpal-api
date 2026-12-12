/**
 * @fileoverview CLI helper that prints two random 256-bit hex secrets for the JWT env vars.
 * Run with `node helpers/generateKeys.js`.
 */

const crypto = require('crypto')

const key1 = crypto.randomBytes(32).toString('hex')
const key2 = crypto.randomBytes(32).toString('hex')
console.table({key1, key2})