const crypto = require('crypto')
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3')
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner')

const ALLOWED_CONTENT_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
])

const EXTENSION_BY_CONTENT_TYPE = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
}

function getRequiredEnv(name) {
    const value = process.env[name]
    if (!value) {
        throw new Error(`Missing required environment variable: ${name}`)
    }
    return value
}

function getS3Client() {
    return new S3Client({
        region: getRequiredEnv('AWS_REGION'),
        credentials: {
            accessKeyId: getRequiredEnv('AWS_ACCESS_KEY_ID'),
            secretAccessKey: getRequiredEnv('AWS_SECRET_ACCESS_KEY'),
        },
        // Avoid automatic CRC32 checksums on presigned PUT URLs — browsers cannot satisfy them.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
    })
}

function getBucket() {
    return getRequiredEnv('S3_BUCKET')
}

function getPublicBaseUrl() {
    const bucket = getBucket()
    const region = getRequiredEnv('AWS_REGION')
    const derived = `https://${bucket}.s3.${region}.amazonaws.com`

    const override = process.env.S3_PUBLIC_BASE_URL?.replace(/\/$/, '')
    if (!override || override === derived) {
        return derived
    }

    // Optional override for a custom CDN domain (e.g. CloudFront), not regional S3 URLs.
    return override
}

function buildObjectKey(userId, contentType) {
    const extension = EXTENSION_BY_CONTENT_TYPE[contentType]
    const uuid = crypto.randomUUID()
    return `profiles/${userId}/${uuid}.${extension}`
}

function buildPublicUrl(key) {
    return `${getPublicBaseUrl()}/${key}`
}

function extractKeyFromUrl(imageUrl) {
    if (!imageUrl || typeof imageUrl !== 'string') {
        return null
    }

    const publicBaseUrl = getPublicBaseUrl()
    if (!imageUrl.startsWith(`${publicBaseUrl}/`)) {
        return null
    }

    return imageUrl.slice(publicBaseUrl.length + 1)
}

function validateContentType(contentType) {
    if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
        const error = new Error('Unsupported image content type')
        error.status = 400
        error.expose = true
        throw error
    }
}

async function createPresignedUpload({ userId, contentType }) {
    validateContentType(contentType)

    const key = buildObjectKey(userId, contentType)
    const command = new PutObjectCommand({
        Bucket: getBucket(),
        Key: key,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000',
    })

    const uploadUrl = await getSignedUrl(getS3Client(), command, {
        expiresIn: 300,
        signableHeaders: new Set(['content-type']),
    })

    return {
        uploadUrl,
        imageUrl: buildPublicUrl(key),
        key,
    }
}

async function uploadBuffer({ key, buffer, contentType }) {
    validateContentType(contentType)

    await getS3Client().send(new PutObjectCommand({
        Bucket: getBucket(),
        Key: key,
        Body: buffer,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000',
    }))

    return buildPublicUrl(key)
}

async function deleteObject(key) {
    if (!key) {
        return
    }

    await getS3Client().send(new DeleteObjectCommand({
        Bucket: getBucket(),
        Key: key,
    }))
}

function isAllowedImageUrl(imageUrl) {
    return typeof imageUrl === 'string'
        && imageUrl.startsWith(`${getPublicBaseUrl()}/`)
        && !imageUrl.startsWith('data:')
}

function isOwnedImageKey(userId, key) {
    if (!key || !userId) {
        return false
    }

    return key.startsWith(`profiles/${userId.toString()}/`)
}

module.exports = {
    ALLOWED_CONTENT_TYPES,
    buildObjectKey,
    buildPublicUrl,
    createPresignedUpload,
    deleteObject,
    extractKeyFromUrl,
    isAllowedImageUrl,
    isOwnedImageKey,
    uploadBuffer,
    validateContentType,
}
