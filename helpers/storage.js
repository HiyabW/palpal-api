const crypto = require('crypto')
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3')
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner')
const { put: putBlob, del: deleteBlob } = require('@vercel/blob')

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

const BLOB_PUBLIC_HOST_SUFFIX = '.public.blob.vercel-storage.com'

function getRequiredEnv(name) {
    const value = process.env[name]
    if (!value) {
        throw new Error(`Missing required environment variable: ${name}`)
    }
    return value
}

function getOptionalEnv(name) {
    return process.env[name] || null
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

function hasBlobToken() {
    return Boolean(getOptionalEnv('BLOB_READ_WRITE_TOKEN'))
}

function buildObjectKey(userId, contentType) {
    const extension = EXTENSION_BY_CONTENT_TYPE[contentType]
    const uuid = crypto.randomUUID()
    return `profiles/${userId}/${uuid}.${extension}`
}

function buildPublicUrl(key) {
    return `${getPublicBaseUrl()}/${key}`
}

function isBlobImageUrl(imageUrl) {
    if (!imageUrl || typeof imageUrl !== 'string') {
        return false
    }

    try {
        const { hostname, protocol } = new URL(imageUrl)
        return protocol === 'https:' && hostname.endsWith(BLOB_PUBLIC_HOST_SUFFIX)
    } catch {
        return false
    }
}

function extractKeyFromUrl(imageUrl) {
    if (!imageUrl || typeof imageUrl !== 'string') {
        return null
    }

    if (isBlobImageUrl(imageUrl)) {
        try {
            const { pathname } = new URL(imageUrl)
            return pathname.replace(/^\//, '') || null
        } catch {
            return null
        }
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

/**
 * Server-side profile image upload. Prefers Vercel Blob when configured so the
 * browser never needs S3 CORS; falls back to S3 PutObject.
 */
async function uploadProfileImageBuffer({ userId, buffer, contentType }) {
    validateContentType(contentType)

    const key = buildObjectKey(userId, contentType)

    if (hasBlobToken()) {
        const blob = await putBlob(key, buffer, {
            access: 'public',
            contentType,
            token: getRequiredEnv('BLOB_READ_WRITE_TOKEN'),
            addRandomSuffix: false,
            cacheControlMaxAge: 31536000,
        })
        return {
            imageUrl: blob.url,
            key,
        }
    }

    const imageUrl = await uploadBuffer({ key, buffer, contentType })
    return { imageUrl, key }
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

async function deleteImageByUrl(imageUrl) {
    if (!imageUrl || typeof imageUrl !== 'string') {
        return
    }

    if (isBlobImageUrl(imageUrl)) {
        if (!hasBlobToken()) {
            return
        }
        await deleteBlob(imageUrl, {
            token: getRequiredEnv('BLOB_READ_WRITE_TOKEN'),
        })
        return
    }

    const key = extractKeyFromUrl(imageUrl)
    await deleteObject(key)
}

function isAllowedImageUrl(imageUrl) {
    if (typeof imageUrl !== 'string' || imageUrl.startsWith('data:')) {
        return false
    }

    if (isBlobImageUrl(imageUrl)) {
        return true
    }

    return imageUrl.startsWith(`${getPublicBaseUrl()}/`)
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
    deleteImageByUrl,
    deleteObject,
    extractKeyFromUrl,
    isAllowedImageUrl,
    isBlobImageUrl,
    isOwnedImageKey,
    uploadBuffer,
    uploadProfileImageBuffer,
    validateContentType,
}
