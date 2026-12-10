const express = require('express')
const router = express.Router()
const createError = require('http-errors')
const Listing = require('../models/listingModels')
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')
const {
    createListingSchema,
    updateListingSchema,
} = require('../helpers/validationSchema')
const { isObjectId } = require('../helpers/objectId')
const {
    applyListingBody,
    assertCanPublish,
    assertListingMember,
    assertValidListingPhotos,
    getListingPhotoOwnerIds,
    isDuplicateLiveAddressError,
} = require('../helpers/listing')

async function findListingById(listingId) {
    if (!isObjectId(listingId)) throw createError.BadRequest('Invalid listing id')
    const listing = await Listing.findById(listingId)
    if (!listing) throw createError.NotFound('Listing not found')
    return listing
}

function sendListing(res, listing) {
    res.send({ listing })
}

router.post(
    '/',
    validate(createListingSchema),
    asyncHandler(async (req, res) => {
        const listing = new Listing({
            createdBy: req.user._id,
            status: 'draft',
        })
        assertValidListingPhotos(req.body.photos, [req.user._id])
        applyListingBody(listing, req.body)
        await listing.save()
        sendListing(res, listing)
    })
)

router.put(
    '/:listingId',
    validate(updateListingSchema),
    asyncHandler(async (req, res) => {
        const listing = await findListingById(req.params.listingId)
        assertListingMember(listing, req.user._id)

        if (listing.status === 'archived') {
            throw createError.BadRequest('Archived listings cannot be edited')
        }

        assertValidListingPhotos(req.body.photos, getListingPhotoOwnerIds(listing))
        applyListingBody(listing, req.body)
        await listing.save()
        sendListing(res, listing)
    })
)

router.post(
    '/:listingId/publish',
    asyncHandler(async (req, res) => {
        const listing = await findListingById(req.params.listingId)
        assertListingMember(listing, req.user._id)
        assertCanPublish(listing)

        listing.status = 'live'
        try {
            await listing.save()
        } catch (err) {
            if (isDuplicateLiveAddressError(err)) {
                listing.status = 'draft'
                throw createError.Conflict(
                    'A live listing already exists for this address'
                )
            }
            throw err
        }

        sendListing(res, listing)
    })
)

router.post(
    '/:listingId/archive',
    asyncHandler(async (req, res) => {
        const listing = await findListingById(req.params.listingId)
        assertListingMember(listing, req.user._id)

        if (listing.status === 'archived') {
            throw createError.BadRequest('Listing is already archived')
        }

        listing.status = 'archived'
        await listing.save()
        sendListing(res, listing)
    })
)

module.exports = router
