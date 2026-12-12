/**
 * @fileoverview User model: account, onboarding answers, preferences, socials, verification
 * and settings. Hashes passwords on save.
 */

const mongoose = require('mongoose')
const Schema = mongoose.Schema
const bcrypt = require('bcryptjs')

const UserSchema = new Schema({
    email: {
        type: String,
        required: true,
        lowercase: true,
        unique: true
    },
    pendingEmail: {
        type: String,
        required: false,
        lowercase: true,
    },
    emailChangeTokenHash: {
        type: String,
        required: false,
        select: false,
    },
    emailChangeExpiresAt: {
        type: Date,
        required: false,
        select: false,
    },
    password: {
        type: String,
        required: true
    },
    ssoAccounts: {
        type: [
            {
                _id: false,
                provider: { type: String, enum: ['apple', 'google'], required: true },
                sub: { type: String, required: true },
                email: { type: String, required: false },
                picture: { type: String, required: false },
                importedPicture: { type: String, required: false },
                linkedAt: { type: Date, required: false },
            },
        ],
        default: undefined,
        select: false,
    },
    phone: {
        type: String,
        required: false
    },
    phoneVerifiedAt: {
        type: Date,
        required: false,
    },
    username: {
        type: String,
        required: false,
        lowercase: true,
        trim: true,
        unique: true,
        sparse: true,
    },
    roomsMode: {
        type: String,
        enum: ['vacancy', 'fill'],
        required: false,
    },
    lastActiveAt: {
        type: Date,
        required: false,
    },
    name: {
        type: String,
        required: false
    },
    age: {
        type: Date,
        required: false
    },
    agePreferences: {
        type: [{ min: Number, max: Number }],
        required: false,
    },
    genderPreferences: {
        type: [String],
        required: false,
    },
    cleanlinessPreferences: {
        type: String,
        required: false,
    },
    petPreferences: {
        type: String,
        required: false,
    },
    smokerPreferences: {
        type: String,
        required: false,
    },
    guestPreferences: {
        type: String,
        required: false,
    },
    budget: {
        type: Array,
        required: false
    },
    city: {
        type: Array,
        required: false
    },
    neighborhoodId: {
        type: String,
        required: false,
    },
    neighborhood: {
        type: String,
        required: false,
    },
    metro: {
        type: String,
        enum: ['los-angeles', 'new-york'],
        required: false,
    },
    location: {
        type: {
            type: String,
            enum: ['Point'],
            required: false,
        },
        coordinates: {
            type: [Number],
            required: false,
        },
    },
    gender: {
        type: String,
        required: false
    },
    leaseType: {
        type: Array,
        required: false
    },
    bio: {
        type: String,
        required: false
    },
    // True while the bio is the starter one written at onboarding (KAN-164).
    bioGenerated: {
        type: Boolean,
        default: false,
    },
    expectedMoveOut: {
        type: Date,
        required: false
    },
    /** ± months around expectedMoveOut for feed filter/score (KAN-125). */
    moveInFlexibilityMonths: {
        type: Number,
        required: false,
        min: 0,
        max: 12,
        default: 0,
    },
    hobbies: {
        type: Array,
        required: false
    },
    instagram: {
        type: String,
        required: false,
    },
    twitter: {
        type: String,
        required: false,
    },
    tiktok: {
        type: String,
        required: false,
    },
    // Latest public pins from an optional Pinterest board. The link is saved with the snapshot.
    pinterestBoard: {
        type: new Schema(
            {
                url: { type: String, required: true },
                name: { type: String, required: false },
                owner: { type: String, required: false },
                pins: {
                    type: [
                        new Schema(
                            {
                                id: { type: String, required: true },
                                imageUrl: { type: String, required: true },
                                link: { type: String, required: true },
                                description: { type: String, required: false },
                            },
                            { _id: false }
                        ),
                    ],
                    default: undefined,
                },
                fetchedAt: { type: Date, required: false },
                brokenAt: { type: Date, required: false },
                brokenReason: { type: String, required: false, enum: ['gone', 'private', 'unreachable'] },
                failCount: { type: Number, required: false },
            },
            { _id: false }
        ),
        required: false,
    },
    // Integration hub apps on the card (KAN-200): a snapshot read from a pasted public link.
    integrations: {
        type: [
            new Schema(
                {
                    provider: {
                        type: String,
                        required: true,
                        enum: ['steam', 'spotify', 'appleMusic', 'letterboxd', 'goodreads', 'youtube', 'strava'],
                    },
                    url: { type: String, required: true },
                    title: { type: String, required: false },
                    subtitle: { type: String, required: false },
                    imageUrl: { type: String, required: false },
                    embedUrl: { type: String, required: false },
                    items: {
                        type: [
                            new Schema(
                                {
                                    id: { type: String, required: false },
                                    title: { type: String, required: false },
                                    subtitle: { type: String, required: false },
                                    imageUrl: { type: String, required: false },
                                    link: { type: String, required: false },
                                },
                                { _id: false }
                            ),
                        ],
                        default: undefined,
                    },
                    fetchedAt: { type: Date, required: false },
                    brokenAt: { type: Date, required: false },
                    brokenReason: { type: String, required: false, enum: ['gone', 'private', 'unreachable'] },
                    failCount: { type: Number, required: false },
                },
                { _id: false }
            ),
        ],
        default: undefined,
    },
    // Verified social ownership (KAN-141 / KAN-143). Legacy string fields remain for seed/display.
    socialConnections: {
        instagram: {
            providerUserId: { type: String, required: false },
            handle: { type: String, required: false },
            profileUrl: { type: String, required: false },
            verifiedAt: { type: Date, required: false },
            method: { type: String, required: false },
            feedSnapshot: {
                type: [
                    {
                        id: { type: String, required: false },
                        permalink: { type: String, required: true },
                        thumbnailUrl: { type: String, required: false },
                    },
                ],
                required: false,
                default: undefined,
            },
            snapshotAt: { type: Date, required: false },
        },
        twitter: {
            providerUserId: { type: String, required: false },
            handle: { type: String, required: false },
            profileUrl: { type: String, required: false },
            verifiedAt: { type: Date, required: false },
            method: { type: String, required: false },
        },
        tiktok: {
            providerUserId: { type: String, required: false },
            handle: { type: String, required: false },
            profileUrl: { type: String, required: false },
            verifiedAt: { type: Date, required: false },
            method: { type: String, required: false },
        },
    },
    instagramBioChallenge: {
        type: Object,
        required: false,
        default: undefined,
    },
    prompts: {
        type: [
            {
                id: { type: String, required: false },
                prompt: { type: String, required: true },
                answer: { type: String, required: true },
                emoji: { type: String, required: false },
            },
        ],
        required: false,
        default: undefined,
    },
    // Explicit join date for “New here” (ObjectId age is unreliable for seeded users).
    joinedAt: {
        type: Date,
        required: false,
    },
    // Identity verification (FaceID / settings). Defaults false; set true after successful verify.
    isVerified: {
        type: Boolean,
        default: false,
    },
    // Feed filter: only show people who have finished identity verification.
    verifiedOnly: {
        type: Boolean,
        default: false,
    },
    identityVerifiedAt: {
        type: Date,
        required: false,
    },
    isOnboarded: {
        type: Boolean,
        default: false,
    },
    theme: {
        type: String,
        enum: ['dark', 'light'],
        default: 'dark',
    },
}, { timestamps: true })

UserSchema.index({ city: 1, gender: 1, expectedMoveOut: 1 })
// Geo first so $geoNear can filter gender and move-in inside the index (KAN-191).
UserSchema.index({ location: '2dsphere', gender: 1, expectedMoveOut: 1 })
UserSchema.index(
    { 'ssoAccounts.provider': 1, 'ssoAccounts.sub': 1 },
    { unique: true, partialFilterExpression: { 'ssoAccounts.sub': { $exists: true } } }
)
UserSchema.index(
    { 'socialConnections.instagram.providerUserId': 1 },
    { unique: true, sparse: true }
)
UserSchema.index(
    { 'socialConnections.twitter.providerUserId': 1 },
    { unique: true, sparse: true }
)
UserSchema.index(
    { 'socialConnections.tiktok.providerUserId': 1 },
    { unique: true, sparse: true }
)

/**
 * Whether a stored password is already a bcrypt hash.
 * @param value - Stored password value.
 * @returns True for a bcrypt hash.
 */
function isBcryptHash(value) {
    return typeof value === 'string' && /^\$2[aby]\$/.test(value)
}

UserSchema.pre('save', async function () {
    if (!this.isModified('password')) return
    this.password = await bcrypt.hash(this.password, 10)
})

UserSchema.methods.isValidPassword = async function (password) {
    const currPassword = this.password
    if (isBcryptHash(currPassword)) {
        return bcrypt.compare(password, currPassword)
    }
    // Legacy plaintext from broken pre-save hook (Mongoose 8 race)
    if (password === currPassword) {
        this.password = password
        this.markModified('password')
        await this.save()
        return true
    }
    return false
}

const User = mongoose.model('user', UserSchema)
module.exports = User