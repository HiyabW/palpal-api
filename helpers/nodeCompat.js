/**
 * @fileoverview Node 26 compatibility shim: restores `buffer.SlowBuffer`, which older JWT
 * dependencies (buffer-equal-constant-time) touch at require time. Without it the
 * serverless boot crashes. Must be required before those dependencies.
 */
const buffer = require('buffer')

if (typeof buffer.SlowBuffer === 'undefined') {
    buffer.SlowBuffer = buffer.Buffer
}
