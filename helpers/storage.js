/**
 * @fileoverview Profile image storage on S3 or Vercel Blob: keys, public URLs, uploads,
 * presigned uploads, deletes and ownership checks.
 */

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

const ONE_YEAR_SECONDS = 31536000
const PRESIGNED_URL_TTL_SECONDS = 300
const BLOB_PUBLIC_HOST_SUFFIX = '.public.blob.vercel-storage.com'

/**
 * Reads a required environment variable.
 * @param name - Variable name.
 * @returns Its value.
 * @throws Error when it is not set.
 */
function getRequiredEnv(name) {
    const value = process.env[name]
    if (!value) {
        throw new Error(`Missing required environment variable: ${name}`)
    }
    return value
}

/**
 * Reads an optional environment variable.
 * @param name - Variable name.
 * @returns Its value, or null.
 */
function getOptionalEnv(name) {
    return process.env[name] || null
}

/**
 * Creates an S3 client from the environment.
 * @returns The client.
 */
function getS3Client() {
    return new S3Client({
        region: getRequiredEnv('AWS_REGION'),
        credentials: {
            accessKeyId: getRequiredEnv('AWS_ACCESS_KEY_ID'),
            secretAccessKey: getRequiredEnv('AWS_SECRET_ACCESS_KEY'),
        },
        // Browsers cannot satisfy automatic CRC32 checksums on presigned PUT URLs.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
    })
}

/**
 * Name of the S3 bucket.
 * @returns The bucket name.
 */
function getBucket() {
    return getRequiredEnv('S3_BUCKET')
}

/**
 * Public base URL for S3 objects: the regional bucket URL, or S3_PUBLIC_BASE_URL for a CDN domain.
 * @returns The base URL without a trailing slash.
 */
function getPublicBaseUrl() {
    const bucket = getBucket()
    const region = getRequiredEnv('AWS_REGION')
    const derived = `https://${bucket}.s3.${region}.amazonaws.com`

    const override = process.env.S3_PUBLIC_BASE_URL?.replace(/\/$/, '')
    if (!override || override === derived) {
        return derived
    }

    return override
}

/**
 * Whether Vercel Blob is configured.
 * @returns True when BLOB_READ_WRITE_TOKEN is set.
 */
function hasBlobToken() {
    return Boolean(getOptionalEnv('BLOB_READ_WRITE_TOKEN'))
}

/**
 * Builds a unique object key under the owner's `profiles/<userId>/` prefix.
 * @param userId - Owner user id.
 * @param contentType - Image content type.
 * @returns The object key.
 */
function buildObjectKey(userId, contentType) {
    const extension = EXTENSION_BY_CONTENT_TYPE[contentType]
    const uuid = crypto.randomUUID()
    return `profiles/${userId}/${uuid}.${extension}`
}

/**
 * Public S3 URL for an object key.
 * @param key - Object key.
 * @returns The URL.
 */
function buildPublicUrl(key) {
    return `${getPublicBaseUrl()}/${key}`
}

/**
 * Whether a URL is an HTTPS Vercel Blob public URL.
 * @param imageUrl - Image URL.
 * @returns True for Vercel Blob URLs.
 */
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

/**
 * Extracts the object key from a Blob or S3 public URL.
 * @param imageUrl - Image URL.
 * @returns The key, or null for foreign URLs.
 */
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

/**
 * Rejects image types other than JPEG, PNG and WebP.
 * @param contentType - Content type.
 * @throws Error with status 400 for unsupported types.
 */
function validateContentType(contentType) {
    if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
        const error = new Error('Unsupported image content type')
        error.status = 400
        throw error
    }
}

/**
 * Creates a five-minute presigned S3 PUT URL for a direct browser upload.
 * @param params - Upload parameters.
 * @param params.userId - Owner user id.
 * @param params.contentType - Image content type.
 * @returns The upload URL, the resulting public URL and the key.
 */
async function createPresignedUpload({ userId, contentType }) {
    validateContentType(contentType)

    const key = buildObjectKey(userId, contentType)
    const command = new PutObjectCommand({
        Bucket: getBucket(),
        Key: key,
        ContentType: contentType,
        CacheControl: `public, max-age=${ONE_YEAR_SECONDS}`,
    })

    const uploadUrl = await getSignedUrl(getS3Client(), command, {
        expiresIn: PRESIGNED_URL_TTL_SECONDS,
        signableHeaders: new Set(['content-type']),
    })

    return {
        uploadUrl,
        imageUrl: buildPublicUrl(key),
        key,
    }
}

/**
 * Uploads bytes to S3.
 * @param params - Upload parameters.
 * @param params.key - Object key.
 * @param params.buffer - Image bytes.
 * @param params.contentType - Image content type.
 * @returns The public URL.
 */
async function uploadBuffer({ key, buffer, contentType }) {
    validateContentType(contentType)

    await getS3Client().send(new PutObjectCommand({
        Bucket: getBucket(),
        Key: key,
        Body: buffer,
        ContentType: contentType,
        CacheControl: `public, max-age=${ONE_YEAR_SECONDS}`,
    }))

    return buildPublicUrl(key)
}

/**
 * Uploads a profile image from the server. Prefers Vercel Blob when configured so the browser
 * never needs S3 CORS; falls back to S3.
 * @param params - Upload parameters.
 * @param params.userId - Owner user id, used in the object key.
 * @param params.buffer - Image bytes.
 * @param params.contentType - JPEG, PNG or WebP content type.
 * @returns The public image URL and object key.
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
            cacheControlMaxAge: ONE_YEAR_SECONDS,
        })
        return {
            imageUrl: blob.url,
            key,
        }
    }

    const imageUrl = await uploadBuffer({ key, buffer, contentType })
    return { imageUrl, key }
}

/**
 * Deletes an S3 object; empty keys are ignored.
 * @param key - Object key.
 * @returns Resolves once deleted.
 */
async function deleteObject(key) {
    if (!key) {
        return
    }

    await getS3Client().send(new DeleteObjectCommand({
        Bucket: getBucket(),
        Key: key,
    }))
}

/**
 * Deletes an image by its public URL from Blob or S3.
 * @param imageUrl - Image URL.
 * @returns Resolves once deleted.
 */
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

/**
 * Whether a URL points at Vercel Blob or the configured S3 bucket.
 * @param imageUrl - Image URL.
 * @returns True for allowed storage URLs.
 */
function isAllowedImageUrl(imageUrl) {
    if (typeof imageUrl !== 'string' || imageUrl.startsWith('data:')) {
        return false
    }

    if (isBlobImageUrl(imageUrl)) {
        return true
    }

    return imageUrl.startsWith(`${getPublicBaseUrl()}/`)
}

/**
 * Whether an object key belongs to the user's `profiles/<userId>/` prefix.
 * @param userId - User id.
 * @param key - Object key.
 * @returns True when owned.
 */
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
