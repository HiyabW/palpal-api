/**
 * @fileoverview Rooms listing routes: create/edit/publish listings, invites, tenants,
 * seeker swipes on listings and the listings feed.
 */

const express = require('express')
const router = express.Router()
const createError = require('http-errors')
const Listing = require('../models/listingModels')
const ListingInvite = require('../models/listingInviteModels')
const User = require('../models/userModels')
const asyncHandler = require('../helpers/asyncHandler')
const validate = require('../helpers/validate')
const { normalizeUsername } = require('../helpers/onboarding')
const {
    createListingSchema,
    updateListingSchema,
    inviteListingSchema,
    listingCandidatesSchema,
} = require('../helpers/validationSchema')
const {
    applyListingBody,
    assertCanPublish,
    assertListingMember,
    assertValidListingPhotos,
    getListingPhotoOwnerIds,
    isDuplicateLiveAddressError,
} = require('../helpers/listing')
const {
    assertCanActAsLiveTenant,
    assertNoFullAddress,
    assertSeekerAccess,
    buildBadgeTraits,
    buildHouseholdBadgeTraits,
    deriveHouseholdPrefs,
    findUserByInvitee,
    getAcceptedTenantUsers,
    getSwipedListingIdsForSeeker,
    getSwipedSeekerIdsForTenant,
    inviteeMatchesUser,
    isPendingTenant,
    passesHouseholdHardFilters,
    publicListingPayload,
    scoreListingForSeeker,
    scoreSeekerAgainstHousehold,
} = require('../helpers/listingRooms')
const {
    getBlockedListingIds,
    getBlockedUserIds,
} = require('../helpers/moderation')

/**
 * Loads a listing or throws 404.
 * @param listingId - Listing id.
 * @returns The listing.
 * @throws {NotFound} When it doesn't exist.
 */
async function findListingById(listingId) {
    const listing = await Listing.findById(listingId)
    if (!listing) throw createError.NotFound('Listing not found')
    return listing
}

/**
 * Sends a listing in the standard `{ listing }` response shape.
 * @param res - Express response.
 * @param listing - Listing to send.
 * @returns Nothing.
 */
function sendListing(res, listing) {
    res.send({ listing })
}

/**
 * Normalises whichever invitee identifier the body carries (invitee, username, email or phone).
 * @param body - Request body.
 * @returns The normalised identifier, or null when none was given.
 */
function resolveInviteeInput(body) {
    if (body.invitee) return String(body.invitee).trim()
    if (body.username) return normalizeUsername(body.username)
    if (body.email) return String(body.email).trim().toLowerCase()
    if (body.phone) return String(body.phone).trim()
    return null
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

router.post(
    '/candidates',
    validate(listingCandidatesSchema),
    asyncHandler(async (req, res) => {
        const listing = await findListingById(req.body.listingId)
        assertCanActAsLiveTenant(listing, req.user._id)

        if (isPendingTenant(listing, req.user._id)) {
            throw createError.Forbidden('Pending tenants cannot swipe')
        }

        const householdUsers = await getAcceptedTenantUsers(listing)
        const householdPrefs = deriveHouseholdPrefs(householdUsers)
        const swiped = await getSwipedSeekerIdsForTenant(listing._id, req.user._id)
        const householdIds = new Set(householdUsers.map((user) => String(user._id)))
        const blockedUserIds = await getBlockedUserIds(req.user._id)

        const seekers = await User.find({
            _id: { $nin: [...householdIds, ...blockedUserIds] },
            roomsMode: { $ne: 'vacancy' },
            gender: { $exists: true, $ne: null },
            age: { $exists: true, $ne: null },
        })

        const today = new Date()
        const candidates = []
        for (const seeker of seekers) {
            if (swiped.has(String(seeker._id))) continue
            if (!passesHouseholdHardFilters(seeker, householdPrefs, today)) continue

            candidates.push({
                id: seeker._id,
                name: seeker.name,
                username: seeker.username,
                gender: seeker.gender,
                age: seeker.age,
                city: seeker.city,
                bio: seeker.bio,
                compatibilityScore: scoreSeekerAgainstHousehold(
                    seeker,
                    householdUsers,
                    today
                ),
                badgeTraits: buildBadgeTraits(seeker),
            })
        }

        candidates.sort((a, b) => b.compatibilityScore - a.compatibilityScore)
        res.send({ candidates })
    })
)

router.post(
    '/feed',
    asyncHandler(async (req, res) => {
        const seeker = await User.findById(req.user._id)
        if (!seeker) throw createError.NotFound('User not found')
        assertSeekerAccess(seeker)

        const swipedListingIds = await getSwipedListingIdsForSeeker(seeker._id)
        const blockedListingIds = new Set(await getBlockedListingIds(seeker._id))
        const blockedUserIds = new Set(await getBlockedUserIds(seeker._id))
        const liveListings = await Listing.find({ status: 'live' })

        const today = new Date()
        const feed = []

        for (const listing of liveListings) {
            if (swipedListingIds.has(String(listing._id))) continue
            if (blockedListingIds.has(String(listing._id))) continue
            if (blockedUserIds.has(String(listing.createdBy))) continue
            if (String(listing.createdBy) === String(seeker._id)) continue
            if (listing.tenants.some((tenant) => String(tenant.userId) === String(seeker._id))) {
                continue
            }

            if (Array.isArray(seeker.city) && seeker.city.length) {
                if (!seeker.city.includes(listing.city)) continue
            }

            const householdUsers = await getAcceptedTenantUsers(listing)
            const payload = publicListingPayload(listing, {
                compatibilityScore: scoreListingForSeeker(
                    seeker,
                    listing,
                    householdUsers,
                    today
                ),
                badgeTraits: buildHouseholdBadgeTraits(householdUsers),
            })
            assertNoFullAddress(payload)
            feed.push(payload)
        }

        feed.sort((a, b) => (b.compatibilityScore || 0) - (a.compatibilityScore || 0))
        res.send({ listings: feed })
    })
)

router.post(
    '/invites/:inviteId/accept',
    asyncHandler(async (req, res) => {
        const invite = await ListingInvite.findById(req.params.inviteId)
        if (!invite) throw createError.NotFound('Invite not found')
        if (invite.status !== 'pending') {
            throw createError.BadRequest('Invite is no longer pending')
        }

        const user = await User.findById(req.user._id)
        if (!inviteeMatchesUser(invite.invitee, user)) {
            throw createError.Forbidden('Invite is not addressed to this user')
        }

        const listing = await findListingById(invite.listingId)
        const existing = listing.tenants.find(
            (tenant) => String(tenant.userId) === String(user._id)
        )

        if (existing) {
            existing.status = 'accepted'
            existing.joinedAt = existing.joinedAt || new Date()
        } else {
            listing.tenants.push({
                userId: user._id,
                status: 'accepted',
                joinedAt: new Date(),
            })
        }

        invite.status = 'accepted'
        await Promise.all([listing.save(), invite.save()])

        res.send({ listing, invite })
    })
)

router.post(
    '/invites/:inviteId/decline',
    asyncHandler(async (req, res) => {
        const invite = await ListingInvite.findById(req.params.inviteId)
        if (!invite) throw createError.NotFound('Invite not found')
        if (invite.status !== 'pending') {
            throw createError.BadRequest('Invite is no longer pending')
        }

        const user = await User.findById(req.user._id)
        if (!inviteeMatchesUser(invite.invitee, user)) {
            throw createError.Forbidden('Invite is not addressed to this user')
        }

        const listing = await findListingById(invite.listingId)
        listing.tenants = listing.tenants.filter(
            (tenant) => String(tenant.userId) !== String(user._id)
        )

        invite.status = 'declined'
        await Promise.all([listing.save(), invite.save()])

        res.send({ listing, invite })
    })
)

router.post(
    '/:listingId/invite',
    validate(inviteListingSchema),
    asyncHandler(async (req, res) => {
        const listing = await findListingById(req.params.listingId)
        assertListingMember(listing, req.user._id)

        if (listing.status === 'archived') {
            throw createError.BadRequest('Archived listings cannot send invites')
        }

        const invitee = resolveInviteeInput(req.body)
        if (!invitee) throw createError.BadRequest('Invitee is required')

        if (req.body.phone) {
            const inviteeByPhone = await findUserByInvitee(String(req.body.phone).trim())
            if (!inviteeByPhone?.phoneVerifiedAt) {
                throw createError.BadRequest(
                    'That phone number is not verified and cannot receive invites'
                )
            }
        }

        const inviteeUser = await findUserByInvitee(invitee)
        const storedInvitee = inviteeUser?.username
            || (req.body.email ? String(req.body.email).toLowerCase() : null)
            || (req.body.phone ? String(req.body.phone).trim() : null)
            || (req.body.username ? normalizeUsername(req.body.username) : invitee)

        if (inviteeUser && String(inviteeUser._id) === String(req.user._id)) {
            throw createError.BadRequest('You cannot invite yourself')
        }

        if (inviteeUser && String(inviteeUser._id) === String(listing.createdBy)) {
            throw createError.BadRequest('Listing creator is already a member')
        }

        if (
            inviteeUser &&
            listing.tenants.some(
                (tenant) =>
                    String(tenant.userId) === String(inviteeUser._id) &&
                    tenant.status === 'accepted'
            )
        ) {
            throw createError.Conflict('User is already an accepted tenant')
        }

        let invite
        try {
            invite = await ListingInvite.create({
                listingId: listing._id,
                inviterId: req.user._id,
                invitee: storedInvitee,
                status: 'pending',
            })
        } catch (err) {
            if (err?.code === 11000) {
                throw createError.Conflict('Invite already exists for this person')
            }
            throw err
        }

        if (inviteeUser) {
            const existingTenant = listing.tenants.find(
                (tenant) => String(tenant.userId) === String(inviteeUser._id)
            )
            if (existingTenant) {
                existingTenant.status = 'pending'
            } else {
                listing.tenants.push({
                    userId: inviteeUser._id,
                    status: 'pending',
                    joinedAt: new Date(),
                })
            }
            await listing.save()
        }

        res.status(201).send({ invite, listing })
    })
)

router.delete(
    '/:listingId/tenants/:userId',
    asyncHandler(async (req, res) => {
        const listing = await findListingById(req.params.listingId)
        assertListingMember(listing, req.user._id)

        const targetId = String(req.params.userId)
        if (targetId === String(listing.createdBy)) {
            throw createError.BadRequest('Cannot remove the listing creator')
        }

        const before = listing.tenants.length
        listing.tenants = listing.tenants.filter(
            (tenant) => String(tenant.userId) !== targetId
        )
        if (listing.tenants.length === before) {
            throw createError.NotFound('Tenant not found on listing')
        }

        await listing.save()

        // Notification stub for removed tenant
        res.send({
            listing,
            notification: {
                type: 'tenant_removed',
                userId: targetId,
                listingId: String(listing._id),
                status: 'stubbed',
            },
        })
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
