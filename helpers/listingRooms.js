const createError = require('http-errors')
const User = require('../models/userModels')
const Listing = require('../models/listingModels')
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
const { isListingMember } = require('./listing')
const { getIO } = require('./socket')

function canActAsLiveTenant(listing, userId) {
    if (!listing || listing.status !== 'live') return false
    const uid = String(userId)
    if (String(listing.createdBy) === uid) return true
    return listing.tenants.some(
        (tenant) => String(tenant.userId) === uid && tenant.status === 'accepted'
    )
}

function assertCanActAsLiveTenant(listing, userId) {
    if (!canActAsLiveTenant(listing, userId)) {
        throw createError.Forbidden(
            'Only accepted tenants on a live listing can perform this action'
        )
    }
}

function isPendingTenant(listing, userId) {
    const uid = String(userId)
    return listing.tenants.some(
        (tenant) => String(tenant.userId) === uid && tenant.status === 'pending'
    )
}

function getAcceptedTenantIds(listing) {
    const ids = new Set([String(listing.createdBy)])
    for (const tenant of listing.tenants) {
        if (tenant.status === 'accepted') {
            ids.add(String(tenant.userId))
        }
    }
    return [...ids]
}

async function getAcceptedTenantUsers(listing) {
    const ids = getAcceptedTenantIds(listing)
    return User.find({ _id: { $in: ids } })
}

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

async function findUserByInvitee(raw) {
    const lookup = normalizeInviteeLookup(raw)
    if (!lookup) return null
    return User.findOne({ $or: lookup.clauses })
}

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

function assertNoFullAddress(payload) {
    if (
        payload.addressNormalized != null ||
        payload.address != null ||
        payload.addressNormalized === ''
    ) {
        throw createError.InternalServerError('Full address leaked into public payload')
    }
}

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

async function emitListingMatchCreated(match, conversation) {
    try {
        const io = getIO()
        const payload = {
            matchId: String(match._id),
            listingId: String(match.listingId),
            seekerId: String(match.seekerId),
            triggeringTenantId: String(match.triggeringTenantId),
            conversationId: String(conversation._id),
        }
        for (const participantId of conversation.participants) {
            io.to(String(participantId)).emit('listing_match_created', payload)
            io.to(`conversation:${conversation._id}`).emit('listing_match_created', payload)
        }
    } catch (err) {
        console.error('[socket] failed to emit listing_match_created:', err.message)
    }
}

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

async function findLiveListingOrThrow(listingId) {
    const listing = await Listing.findById(listingId)
    if (!listing) throw createError.NotFound('Listing not found')
    return listing
}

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
    findLiveListingOrThrow,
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
