// Node 26 removed buffer.SlowBuffer. Older jwt deps (buffer-equal-constant-time)
// still touch SlowBuffer.prototype at require-time and crash the serverless boot.
const buffer = require('buffer')

if (typeof buffer.SlowBuffer === 'undefined') {
    buffer.SlowBuffer = buffer.Buffer
}
