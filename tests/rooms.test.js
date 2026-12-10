const request = require('supertest')
const { app } = require('../app')
const {
    authHeader,
    clearDb,
    photoUrlFor,
    registerAndLogin,
    slimSurvey,
    startTestDb,
    stopTestDb,
} = require('./helpers')

async function onboard(app, overrides = {}) {
    const user = await registerAndLogin(app, overrides)
    const username = overrides.username || `user_${String(user.id).slice(-6)}`
    await request(app)
        .post('/auth/survey')
        .set(authHeader(user.accessToken))
        .send({
            ...slimSurvey,
            username,
            phone: overrides.phone || slimSurvey.phone,
            roomsMode: overrides.roomsMode || 'fill',
            gender: overrides.gender || 'Woman',
            genderPreferences: overrides.genderPreferences || ['Women', 'Men'],
            city: overrides.city || ['Los Angeles'],
            agePreferences: overrides.agePreferences || [{ min: 18, max: 50 }],
            name: overrides.name || 'Pad Pal',
            cleanlinessPreferences: 'Important',
            petPreferences: 'Yes',
            hobbies: ['cooking'],
        })
        .expect(200)
    return { ...user, username }
}

async function createLiveListing(app, creator, roommate) {
    const createRes = await request(app)
        .post('/listings')
        .set(authHeader(creator.accessToken))
        .send({
            address: '123 Main Street',
            neighborhood: 'Silver Lake',
            city: 'Los Angeles',
            bed: 2,
            bath: 1,
            rent: 2200,
            moveInDate: '2027-03-01',
            leaseType: 'Annual',
            about: 'Sunny place',
            photos: [photoUrlFor(creator.id)],
        })
        .expect(200)

    const listingId = createRes.body.listing._id

    const inviteRes = await request(app)
        .post(`/listings/${listingId}/invite`)
        .set(authHeader(creator.accessToken))
        .send({ username: roommate.username })
        .expect(201)

    await request(app)
        .post(`/listings/invites/${inviteRes.body.invite._id}/accept`)
        .set(authHeader(roommate.accessToken))
        .expect(200)

    const publishRes = await request(app)
        .post(`/listings/${listingId}/publish`)
        .set(authHeader(creator.accessToken))
        .expect(200)

    expect(publishRes.body.listing.status).toBe('live')
    return publishRes.body.listing
}

describe('Rooms APIs (KAN-14/12/15/16/18)', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('invite accept adds accepted tenant; pending tenant cannot access candidates', async () => {
        const creator = await onboard(app, {
            email: 'creator@test.com',
            username: 'creator1',
            roomsMode: 'vacancy',
        })
        const roommate = await onboard(app, {
            email: 'roomie@test.com',
            username: 'roomie1',
            roomsMode: 'vacancy',
            phone: '5559990001',
        })

        const createRes = await request(app)
            .post('/listings')
            .set(authHeader(creator.accessToken))
            .send({
                address: '9 Oak Ave',
                neighborhood: 'Echo Park',
                city: 'Los Angeles',
                bed: 1,
                bath: 1,
                rent: 1800,
                moveInDate: '2027-04-01',
                photos: [photoUrlFor(creator.id)],
            })
            .expect(200)

        const listingId = createRes.body.listing._id
        const inviteRes = await request(app)
            .post(`/listings/${listingId}/invite`)
            .set(authHeader(creator.accessToken))
            .send({ username: '@roomie1' })
            .expect(201)

        expect(inviteRes.body.invite.status).toBe('pending')
        expect(
            inviteRes.body.listing.tenants.some(
                (tenant) => tenant.status === 'pending'
            )
        ).toBe(true)

        await request(app)
            .post('/listings/candidates')
            .set(authHeader(roommate.accessToken))
            .send({ listingId })
            .expect(403)

        const acceptRes = await request(app)
            .post(`/listings/invites/${inviteRes.body.invite._id}/accept`)
            .set(authHeader(roommate.accessToken))
            .expect(200)

        expect(
            acceptRes.body.listing.tenants.some(
                (tenant) =>
                    String(tenant.userId) === String(roommate.id) &&
                    tenant.status === 'accepted'
            )
        ).toBe(true)
    })

    test('seeker feed omits full address and listing swipe creates group chat', async () => {
        const creator = await onboard(app, {
            email: 'host@test.com',
            username: 'hostuser',
            roomsMode: 'vacancy',
            gender: 'Woman',
            genderPreferences: ['Women', 'Men'],
        })
        const roommate = await onboard(app, {
            email: 'cohost@test.com',
            username: 'cohost',
            roomsMode: 'vacancy',
            phone: '5552223333',
            gender: 'Man',
            genderPreferences: ['Women', 'Men'],
        })
        const seeker = await onboard(app, {
            email: 'seeker@test.com',
            username: 'seeker1',
            roomsMode: 'fill',
            phone: '5554445555',
            gender: 'Woman',
            genderPreferences: ['Women', 'Men'],
        })

        const listing = await createLiveListing(app, creator, roommate)

        const feedRes = await request(app)
            .post('/listings/feed')
            .set(authHeader(seeker.accessToken))
            .expect(200)

        expect(feedRes.body.listings.length).toBeGreaterThanOrEqual(1)
        const card = feedRes.body.listings.find((item) => String(item.id) === String(listing._id))
        expect(card).toBeTruthy()
        expect(card.city).toBe('Los Angeles')
        expect(card.neighborhood).toBe('Silver Lake')
        expect(card.addressNormalized).toBeUndefined()
        expect(card.address).toBeUndefined()
        expect(Array.isArray(card.badgeTraits)).toBe(true)

        const candidatesRes = await request(app)
            .post('/listings/candidates')
            .set(authHeader(creator.accessToken))
            .send({ listingId: listing._id })
            .expect(200)

        expect(
            candidatesRes.body.candidates.some(
                (candidate) => String(candidate.id) === String(seeker.id)
            )
        ).toBe(true)

        await request(app)
            .post('/match/saveListingSwipe')
            .set(authHeader(creator.accessToken))
            .send({
                listingId: listing._id,
                targetUserId: seeker.id,
                isAMatch: true,
            })
            .expect(200)

        const seekerSwipe = await request(app)
            .post('/match/saveListingSwipe')
            .set(authHeader(seeker.accessToken))
            .send({
                listingId: listing._id,
                isAMatch: true,
            })
            .expect(200)

        expect(seekerSwipe.body.matched).toBe(true)
        expect(seekerSwipe.body.match.type).toBe('listing')
        expect(String(seekerSwipe.body.match.seekerId)).toBe(String(seeker.id))
        expect(seekerSwipe.body.match.triggeringTenantId).toBeTruthy()
        expect(seekerSwipe.body.conversation.type).toBe('group')
        expect(seekerSwipe.body.conversation.participants.map(String)).toEqual(
            expect.arrayContaining([
                String(creator.id),
                String(roommate.id),
                String(seeker.id),
            ])
        )

        const getMatch = await request(app)
            .post('/match/getListingMatch')
            .set(authHeader(seeker.accessToken))
            .send({ listingId: listing._id, seekerId: seeker.id })
            .expect(200)

        expect(getMatch.body.isAMatch).toBe(true)

        const groupMessage = await request(app)
            .post('/chat/sendGroupMessage')
            .set(authHeader(seeker.accessToken))
            .send({
                conversationId: seekerSwipe.body.conversation._id,
                message: 'Hello roommates',
            })
            .expect(200)

        expect(groupMessage.body.message).toBe('Hello roommates')
        expect(String(groupMessage.body.conversationId)).toBe(
            String(seekerSwipe.body.conversation._id)
        )

        const chats = await request(app)
            .post('/chat/getChats')
            .set(authHeader(creator.accessToken))
            .expect(200)

        expect(Array.isArray(chats.body.groups)).toBe(true)
        expect(
            chats.body.groups.some(
                (group) =>
                    String(group.id) === String(seekerSwipe.body.conversation._id)
            )
        ).toBe(true)
    })

    test('tenant pass does not hide seeker from another tenant', async () => {
        const creator = await onboard(app, {
            email: 'a@test.com',
            username: 'tenant_a',
            roomsMode: 'vacancy',
        })
        const roommate = await onboard(app, {
            email: 'b@test.com',
            username: 'tenant_b',
            roomsMode: 'vacancy',
            phone: '5550001111',
        })
        const seeker = await onboard(app, {
            email: 'c@test.com',
            username: 'seeker_c',
            roomsMode: 'fill',
            phone: '5550002222',
        })

        const listing = await createLiveListing(app, creator, roommate)

        await request(app)
            .post('/match/saveListingSwipe')
            .set(authHeader(creator.accessToken))
            .send({
                listingId: listing._id,
                targetUserId: seeker.id,
                isAMatch: false,
            })
            .expect(200)

        const creatorFeed = await request(app)
            .post('/listings/candidates')
            .set(authHeader(creator.accessToken))
            .send({ listingId: listing._id })
            .expect(200)

        expect(
            creatorFeed.body.candidates.some(
                (candidate) => String(candidate.id) === String(seeker.id)
            )
        ).toBe(false)

        const roommateFeed = await request(app)
            .post('/listings/candidates')
            .set(authHeader(roommate.accessToken))
            .send({ listingId: listing._id })
            .expect(200)

        expect(
            roommateFeed.body.candidates.some(
                (candidate) => String(candidate.id) === String(seeker.id)
            )
        ).toBe(true)
    })

    test('direct chats still work after listing match types exist', async () => {
        const alice = await onboard(app, {
            email: 'alice@test.com',
            username: 'alice1',
            roomsMode: 'fill',
        })
        const bob = await onboard(app, {
            email: 'bob@test.com',
            username: 'bob1',
            roomsMode: 'fill',
            phone: '5557778888',
        })

        await request(app)
            .post('/match/saveMatch')
            .set(authHeader(alice.accessToken))
            .send({ to: bob.id, isAMatch: true })
            .expect(200)

        await request(app)
            .post('/match/saveMatch')
            .set(authHeader(bob.accessToken))
            .send({ to: alice.id, isAMatch: true })
            .expect(200)

        const sent = await request(app)
            .post('/chat/sendMessage')
            .set(authHeader(alice.accessToken))
            .send({ to: bob.id, message: 'hey bob', date: new Date().toISOString() })
            .expect(200)

        expect(sent.body.message).toBe('hey bob')

        const chats = await request(app)
            .post('/chat/getChats')
            .set(authHeader(alice.accessToken))
            .expect(200)

        expect(chats.body.messages[bob.id] || chats.body.messages[String(bob.id)]).toBeTruthy()
    })
})
