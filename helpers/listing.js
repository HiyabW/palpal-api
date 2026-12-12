/**
 * @fileoverview Room listing rules: membership, photo validation, publish requirements and body mapping.
 */

const createError = require('http-errors')
const { normalizeAddress } = require('./address')
const {
    extractKeyFromUrl,
    isAllowedImageUrl,
    isOwnedImageKey,
} = require('./storage')

/**
 * Fields a draft needs before it can go live.
 */
const PUBLISH_REQUIRED_FIELDS = [
    'addressNormalized',
    'city',
    'neighborhood',
    'bed',
    'bath',
    'rent',
    'moveInDate',
]

/** Listing fields copied as-is from a create/update body (the address is normalized separately). */
const LISTING_BODY_FIELDS = [
    'neighborhood',
    'city',
    'bed',
    'bath',
    'rent',
    'moveInDate',
    'leaseType',
    'about',
    'photos',
]

/**
 * Whether a user created the listing or is an accepted tenant.
 * @param listing - Listing document.
 * @param userId - User id.
 * @returns True for members.
 */
function isListingMember(listing, userId) {
    const uid = String(userId)
    if (String(listing.createdBy) === uid) return true
    return listing.tenants.some(
        (tenant) => String(tenant.userId) === uid && tenant.status === 'accepted'
    )
}

/**
 * Requires the user to be a listing member.
 * @param listing - Listing document.
 * @param userId - User id.
 * @throws {import('http-errors').HttpError} 403 for non-members.
 */
function assertListingMember(listing, userId) {
    if (!isListingMember(listing, userId)) {
        throw createError.Forbidden('You do not have permission to modify this listing')
    }
}

/**
 * Lists required publish fields that are empty.
 * @param listing - Listing document.
 * @returns Missing field names.
 */
function getPublishMissingFields(listing) {
    return PUBLISH_REQUIRED_FIELDS.filter((field) => {
        const value = listing[field]
        return value == null || value === ''
    })
}

/**
 * Whether someone other than the creator has accepted a tenancy.
 * @param listing - Listing document.
 * @returns True when a roommate accepted.
 */
function hasAcceptedRoommate(listing) {
    return listing.tenants.some(
        (tenant) =>
            tenant.status === 'accepted' &&
            String(tenant.userId) !== String(listing.createdBy)
    )
}

/**
 * Users whose uploads may appear in the listing: the creator and accepted tenants.
 * @param listing - Listing document.
 * @returns Owner ids as strings.
 */
function getListingPhotoOwnerIds(listing) {
    const ownerIds = new Set([String(listing.createdBy)])
    for (const tenant of listing.tenants) {
        if (tenant.status === 'accepted') {
            ownerIds.add(String(tenant.userId))
        }
    }
    return ownerIds
}

/**
 * Requires every photo to be an uploaded storage URL owned by a listing member.
 * @param photos - Photo URLs, or undefined when not being changed.
 * @param allowedOwnerIds - Ids whose uploads are allowed.
 * @throws {import('http-errors').HttpError} 400 for invalid or foreign photos.
 */
function assertValidListingPhotos(photos, allowedOwnerIds) {
    if (photos === undefined) return

    if (!Array.isArray(photos)) {
        throw createError.BadRequest('photos must be an array')
    }

    const allowed = allowedOwnerIds instanceof Set
        ? allowedOwnerIds
        : new Set((allowedOwnerIds || []).map(String))

    for (const photoUrl of photos) {
        if (typeof photoUrl !== 'string' || photoUrl.startsWith('data:')) {
            throw createError.BadRequest(
                'Photos must be uploaded to object storage before saving'
            )
        }

        if (!isAllowedImageUrl(photoUrl)) {
            throw createError.BadRequest(
                'Photo URL is not from the configured object storage bucket'
            )
        }

        const key = extractKeyFromUrl(photoUrl)
        const isMemberPhoto = [...allowed].some((ownerId) =>
            isOwnedImageKey(ownerId, key)
        )
        if (!isMemberPhoto) {
            throw createError.BadRequest(
                'Photo URL must be uploaded by a listing member'
            )
        }
    }
}

/**
 * Requires a draft with every required field, at least one member photo and an accepted roommate.
 * @param listing - Listing document.
 * @throws {import('http-errors').HttpError} 400 naming what is missing.
 */
function assertCanPublish(listing) {
    if (listing.status !== 'draft') {
        throw createError.BadRequest('Only draft listings can be published')
    }

    const missing = getPublishMissingFields(listing)
    if (missing.length) {
        throw createError.BadRequest(`Missing required fields: ${missing.join(', ')}`)
    }

    if (!Array.isArray(listing.photos) || listing.photos.length === 0) {
        throw createError.BadRequest('At least one photo is required to go live')
    }

    assertValidListingPhotos(listing.photos, getListingPhotoOwnerIds(listing))

    if (!hasAcceptedRoommate(listing)) {
        throw createError.BadRequest(
            'At least one roommate must accept before going live'
        )
    }
}

/**
 * Copies provided body fields onto the listing, normalizing the address.
 * @param listing - Listing document to mutate.
 * @param body - Validated request body.
 */
function applyListingBody(listing, body) {
    if (body.address !== undefined) {
        listing.addressNormalized = normalizeAddress(body.address)
    }
    for (const field of LISTING_BODY_FIELDS) {
        if (body[field] !== undefined) listing[field] = body[field]
    }
}

/**
 * Whether a Mongo error is the unique-index clash for a second live listing at the same address.
 * @param err - Error from a save.
 * @returns True for that duplicate-key error.
 */
function isDuplicateLiveAddressError(err) {
    return err?.code === 11000 && err?.keyPattern?.addressNormalized
}

module.exports = {
    applyListingBody,
    assertCanPublish,
    assertListingMember,
    assertValidListingPhotos,
    getListingPhotoOwnerIds,
    getPublishMissingFields,
    hasAcceptedRoommate,
    isDuplicateLiveAddressError,
    isListingMember,
    PUBLISH_REQUIRED_FIELDS,
}
