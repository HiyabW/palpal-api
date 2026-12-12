/**
 * @fileoverview Rooms (listing) matching: tenant permissions, invitee lookup, household filters
 * and scoring, public payloads, and resolving mutual seeker/tenant likes into group chats.
 */

const createError = require('http-errors')
const User = require('../models/userModels')
const Match = require('../models/matchModels')
const Conversation = require('../models/conversationModels')
const { normalizeUsername } = require('./onboarding')
const { deriveHouseholdPrefs } = require('./householdPrefs')
const {
    mapGenderPreferences,
    getAge,
    computeScore,
} = require('./feedScoring')
const { buildBadgeTraits, buildHouseholdBadgeTraits } = require('./badgeTraits')
const { getListingPhotoOwnerIds, isListingMember } = require('./listing')
const { emitToUser } = require('./realtime')

/**
 * Whether the user is a member of a live listing.
 * @param listing - Listing document.
 * @param userId - User id.
 * @returns True for members of live listings.
 */
function canActAsLiveTenant(listing, userId) {
    return Boolean(listing) && listing.status === 'live' && isListingMember(listing, userId)
}

/**
 * Requires the user to be a member of a live listing.
 * @param listing - Listing document.
 * @param userId - User id.
 * @throws {import('http-errors').HttpError} 403 otherwise.
 */
function assertCanActAsLiveTenant(listing, userId) {
    if (!canActAsLiveTenant(listing, userId)) {
        throw createError.Forbidden(
            'Only accepted tenants on a live listing can perform this action'
        )
    }
}

/**
 * Whether the user has a pending tenancy invite on the listing.
 * @param listing - Listing document.
 * @param userId - User id.
 * @returns True when pending.
 */
function isPendingTenant(listing, userId) {
    const uid = String(userId)
    return listing.tenants.some(
        (tenant) => String(tenant.userId) === uid && tenant.status === 'pending'
    )
}

/**
 * Ids of the creator and accepted tenants.
 * @param listing - Listing document.
 * @returns User ids as strings.
 */
function getAcceptedTenantIds(listing) {
    return [...getListingPhotoOwnerIds(listing)]
}

/**
 * Loads the creator and accepted tenants.
 * @param listing - Listing document.
 * @returns The user documents.
 */
async function getAcceptedTenantUsers(listing) {
    const ids = getAcceptedTenantIds(listing)
    return User.find({ _id: { $in: ids } })
}

/**
 * Builds the lookup for an invitee typed as a username, email or phone number.
 * @param raw - Invitee as typed.
 * @returns The trimmed value, normalized username and `$or` clauses, or null when blank.
 */
function normalizeInviteeLookup(raw) {
    const value = String(raw || '').trim()
    if (!value) return null

    const username = normalizeUsername(value)
    const email = value.toLowerCase()
    const phoneDigits = value.replace(/\D/g, '')

    const clauses = [{ username }, { email }, { phone: value }]
    if (phoneDigits && phoneDigits !== value) {
        clauses.push({ phone: phoneDigits })
    }

    return { value, username, clauses }
}

/**
 * Finds the user an invitee string refers to.
 * @param raw - Invitee as typed.
 * @returns The user, or null.
 */
async function findUserByInvitee(raw) {
    const lookup = normalizeInviteeLookup(raw)
    if (!lookup) return null
    return User.findOne({ $or: lookup.clauses })
}

/**
 * Whether an invitee string refers to the given user.
 * @param invitee - Invitee as typed.
 * @param user - User document.
 * @returns True when the username, email or phone matches.
 */
function inviteeMatchesUser(invitee, user) {
    if (!invitee || !user) return false
    const lookup = normalizeInviteeLookup(invitee)
    if (!lookup) return false

    const username = normalizeUsername(user.username || '')
    const email = String(user.email || '').toLowerCase()
    const phone = String(user.phone || '')
    const phoneDigits = phone.replace(/\D/g, '')

    return (
        (username && username === lookup.username) ||
        (email && email === lookup.username) ||
        (phone && (phone === lookup.value || phoneDigits === lookup.value.replace(/\D/g, '')))
    )
}

/**
 * Whether a seeker fits the household's derived gender and age preferences.
 * @param seeker - Seeker user.
 * @param householdPrefs - Output of `deriveHouseholdPrefs`.
 * @param today - Reference date.
 * @returns True when the seeker passes.
 */
function passesHouseholdHardFilters(seeker, householdPrefs, today = new Date()) {
    const genderPreferences = mapGenderPreferences(householdPrefs.genderPreferences || [])
    if (genderPreferences.length && !genderPreferences.includes(seeker.gender)) {
        return false
    }

    const ageRanges = householdPrefs.agePreferences || []
    if (ageRanges.length) {
        const age = getAge(today, seeker.age)
        const inRange = ageRanges.some(
            (range) => age >= range.min && age <= range.max
        )
        if (!inRange) return false
    }

    return true
}

/**
 * Shapes a listing for seekers, without the address.
 * @param listing - Listing document.
 * @param extras - Extra fields.
 * @param extras.compatibilityScore - Score for the viewer.
 * @param extras.badgeTraits - Household badge traits.
 * @returns The public payload.
 */
function publicListingPayload(listing, { compatibilityScore, badgeTraits } = {}) {
    return {
        id: listing._id,
        neighborhood: listing.neighborhood,
        city: listing.city,
        bed: listing.bed,
        bath: listing.bath,
        rent: listing.rent,
        moveInDate: listing.moveInDate,
        leaseType: listing.leaseType,
        about: listing.about,
        photos: listing.photos,
        status: listing.status,
        compatibilityScore: compatibilityScore ?? null,
        badgeTraits: badgeTraits || [],
    }
}

/**
 * Guards that a public payload carries no address fields.
 * @param payload - Payload about to be sent.
 * @throws {import('http-errors').HttpError} 500 when an address leaked.
 */
function assertNoFullAddress(payload) {
    if (
        payload.addressNormalized != null ||
        payload.address != null ||
        payload.addressNormalized === ''
    ) {
        throw createError.InternalServerError('Full address leaked into public payload')
    }
}

/**
 * Seekers a tenant already swiped on for a listing.
 * @param listingId - Listing id.
 * @param tenantId - Tenant user id.
 * @returns Seeker ids as strings.
 */
async function getSwipedSeekerIdsForTenant(listingId, tenantId) {
    const swipes = await Match.find(
        {
            type: 'listing',
            listingId,
            from: tenantId,
        },
        { to: 1 }
    ).lean()
    return new Set(swipes.map((swipe) => String(swipe.to)))
}

/**
 * Listings a seeker already swiped on.
 * @param seekerId - Seeker user id.
 * @returns Listing ids as strings.
 */
async function getSwipedListingIdsForSeeker(seekerId) {
    const swipes = await Match.find(
        {
            type: 'listing',
            from: seekerId,
            seekerId,
        },
        { listingId: 1 }
    ).lean()
    return new Set(
        swipes
            .filter((swipe) => swipe.listingId)
            .map((swipe) => String(swipe.listingId))
    )
}

/**
 * Best compatibility score between a seeker and any household member.
 * @param seeker - Seeker user.
 * @param householdUsers - Creator and accepted tenants.
 * @param today - Reference date.
 * @returns The highest score, or 0.
 */
function scoreSeekerAgainstHousehold(seeker, householdUsers, today = new Date()) {
    if (!householdUsers.length) return 0
    const scores = householdUsers.map((tenant) => {
        try {
            return computeScore(tenant, seeker, today)
        } catch {
            return 0
        }
    })
    return Math.max(...scores)
}

/**
 * Scores a listing for a seeker against its primary tenant, falling back to a rent check when
 * profiles are incomplete.
 * @param seeker - Seeker user.
 * @param listing - Listing document.
 * @param householdUsers - Creator and accepted tenants.
 * @param today - Reference date.
 * @returns The score.
 */
function scoreListingForSeeker(seeker, listing, householdUsers, today = new Date()) {
    if (!householdUsers.length) return 0
    const primary = householdUsers[0]
    try {
        return computeScore(seeker, primary, today)
    } catch {
        if (seeker.budget?.[0]?.max != null && listing.rent != null) {
            return Math.abs(seeker.budget[0].max - listing.rent) <= 200 ? 5 : 0
        }
        return 0
    }
}

/**
 * Gets or creates the group chat for a listing match and links it to the match.
 * @param match - Match document (saved with the conversation id).
 * @param listing - Listing document.
 * @returns The conversation.
 */
async function ensureGroupConversationForListingMatch(match, listing) {
    if (match.conversationId) {
        const existing = await Conversation.findById(match.conversationId)
        if (existing) return existing
    }

    const participantIds = new Set(getAcceptedTenantIds(listing))
    participantIds.add(String(match.seekerId))

    let conversation = await Conversation.findOne({
        type: 'group',
        listingId: listing._id,
        matchId: match._id,
    })

    if (!conversation) {
        conversation = await Conversation.create({
            type: 'group',
            listingId: listing._id,
            matchId: match._id,
            participants: [...participantIds],
        })
    }

    match.conversationId = conversation._id
    await match.save()
    return conversation
}

/**
 * Notifies every group chat participant of a new listing match.
 * @param match - Match document.
 * @param conversation - Group conversation.
 * @returns Resolves once all events are published.
 */
async function emitListingMatchCreated(match, conversation) {
    const payload = {
        matchId: String(match._id),
        listingId: String(match.listingId),
        seekerId: String(match.seekerId),
        triggeringTenantId: String(match.triggeringTenantId),
        conversationId: String(conversation._id),
    }
    await Promise.all(
        conversation.participants.map((participantId) =>
            emitToUser(participantId, 'listing_match_created', payload)
        )
    )
}

/**
 * Turns a mutual like (seeker liked the listing, a tenant liked the seeker) into a match with a
 * group chat, or returns the existing one.
 * @param params - Match parameters.
 * @param params.listing - Listing document.
 * @param params.seekerId - Seeker user id.
 * @param params.triggeringTenantId - Tenant whose like completed the match, if known.
 * @returns The match, its conversation and whether it was just created.
 */
async function resolveListingMatch({ listing, seekerId, triggeringTenantId }) {
    const existing = await Match.findOne({
        type: 'listing',
        listingId: listing._id,
        seekerId,
        isAMatch: true,
        conversationId: { $exists: true, $ne: null },
    })
    if (existing?.conversationId) {
        return {
            match: existing,
            conversation: await Conversation.findById(existing.conversationId),
            created: false,
        }
    }

    const seekerLike = await Match.findOne({
        type: 'listing',
        listingId: listing._id,
        from: seekerId,
        seekerId,
        isAMatch: true,
    })
    if (!seekerLike) {
        return { match: null, conversation: null, created: false }
    }

    const tenantQuery = {
        type: 'listing',
        listingId: listing._id,
        to: seekerId,
        isAMatch: true,
    }
    if (triggeringTenantId) {
        tenantQuery.from = triggeringTenantId
    }

    const tenantLike = await Match.findOne(tenantQuery)
    if (!tenantLike) {
        return { match: null, conversation: null, created: false }
    }

    const triggerId = triggeringTenantId || tenantLike.from
    tenantLike.seekerId = seekerId
    tenantLike.triggeringTenantId = triggerId
    tenantLike.isAMatch = true

    const conversation = await ensureGroupConversationForListingMatch(tenantLike, listing)
    await emitListingMatchCreated(tenantLike, conversation)

    return { match: tenantLike, conversation, created: true }
}

/**
 * Blocks users in vacancy mode from the seeker feed.
 * @param user - Signed-in user.
 * @throws {import('http-errors').HttpError} 403 for vacancy-mode users.
 */
function assertSeekerAccess(user) {
    if (user.roomsMode === 'vacancy') {
        throw createError.Forbidden('Seeker feed is gated to seekers')
    }
}

module.exports = {
    assertCanActAsLiveTenant,
    assertNoFullAddress,
    assertSeekerAccess,
    buildBadgeTraits,
    buildHouseholdBadgeTraits,
    canActAsLiveTenant,
    deriveHouseholdPrefs,
    findUserByInvitee,
    getAcceptedTenantIds,
    getAcceptedTenantUsers,
    getSwipedListingIdsForSeeker,
    getSwipedSeekerIdsForTenant,
    inviteeMatchesUser,
    isListingMember,
    isPendingTenant,
    normalizeInviteeLookup,
    passesHouseholdHardFilters,
    publicListingPayload,
    resolveListingMatch,
    scoreListingForSeeker,
    scoreSeekerAgainstHousehold,
}
