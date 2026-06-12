const createError = require('http-errors')
const { normalizeAddress } = require('./address')
const {
    extractKeyFromUrl,
    isAllowedImageUrl,
    isOwnedImageKey,
} = require('./storage')

const PUBLISH_REQUIRED_FIELDS = [
    'addressNormalized',
    'city',
    'neighborhood',
    'bed',
    'bath',
    'rent',
    'moveInDate',
]

function isListingMember(listing, userId) {
    const uid = String(userId)
    if (String(listing.createdBy) === uid) return true
    return listing.tenants.some(
        (tenant) => String(tenant.userId) === uid && tenant.status === 'accepted'
    )
}

function assertListingMember(listing, userId) {
    if (!isListingMember(listing, userId)) {
        throw createError.Forbidden('You do not have permission to modify this listing')
    }
}

function getPublishMissingFields(listing) {
    return PUBLISH_REQUIRED_FIELDS.filter((field) => {
        const value = listing[field]
        if (value == null || value === '') return true
        if (field === 'photos' && Array.isArray(value) && value.length === 0) return true
        return false
    })
}

function hasAcceptedRoommate(listing) {
    return listing.tenants.some(
        (tenant) =>
            tenant.status === 'accepted' &&
            String(tenant.userId) !== String(listing.createdBy)
    )
}

function getListingPhotoOwnerIds(listing) {
    const ownerIds = new Set([String(listing.createdBy)])
    for (const tenant of listing.tenants) {
        if (tenant.status === 'accepted') {
            ownerIds.add(String(tenant.userId))
        }
    }
    return ownerIds
}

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

function applyListingBody(listing, body) {
    const {
        address,
        neighborhood,
        city,
        bed,
        bath,
        rent,
        moveInDate,
        leaseType,
        about,
        photos,
    } = body

    if (address !== undefined) {
        listing.addressNormalized = normalizeAddress(address)
    }
    if (neighborhood !== undefined) listing.neighborhood = neighborhood
    if (city !== undefined) listing.city = city
    if (bed !== undefined) listing.bed = bed
    if (bath !== undefined) listing.bath = bath
    if (rent !== undefined) listing.rent = rent
    if (moveInDate !== undefined) listing.moveInDate = moveInDate
    if (leaseType !== undefined) listing.leaseType = leaseType
    if (about !== undefined) listing.about = about
    if (photos !== undefined) listing.photos = photos
}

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
