const User = require('../models/userModels')
const { locationFieldsFor } = require('../helpers/neighborhoods')
const Image = require('../models/imageModels')
const Match = require('../models/matchModels')
const Chat = require('../models/chatModels')
const { loadPinterestBoard } = require('../helpers/pinterestBoard')

const SEED_NEIGHBORHOOD_IDS = [
    'santa-monica',
    'venice',
    'culver-city',
    'westwood',
    'manhattan-beach',
    'west-hollywood',
    'brentwood',
    'marina-del-rey',
    'mid-wilshire',
    'koreatown',
    'pasadena',
    'williamsburg',
    'park-slope',
    'astoria',
    'echo-park',
    'silver-lake',
    'midtown',
]

const SEED_PASSWORD = 'SeedPass123!'
const CITY = 'Los Angeles, California'
const HEYAB_EMAIL = 'heyabw@gmail.com'
const MESSAGES_PER_CHAT = 70

/** Public boards used when seeding ~80% of profiles with a Pinterest snapshot. */
const SEED_PINTEREST_BOARD_URLS = [
    'https://pin.it/4l8Pj9nY1',
    'https://pin.it/40Z2AR75j',
    'https://pin.it/212723Q8H',
    'https://pin.it/7GxfulcfE',
    'https://pin.it/18P2fbecM',
    'https://pin.it/48SwhqIBF',
]

const seedPinterestBoardCache = new Map()

function portraitUrls(gender, startIdx, count = 3) {
    const base = gender === 'Man' ? 'men' : 'women'
    return Array.from({ length: count }, (_, i) => `https://randomuser.me/api/portraits/${base}/${startIdx + i}.jpg`)
}

function birthdayFromAge(age) {
    const date = new Date()
    date.setFullYear(date.getFullYear() - age)
    date.setMonth(6)
    date.setDate(15)
    return date
}

const SEED_MOVE_IN_DATE = new Date(Date.UTC(2027, 2, 1))

const {
    PROMPT_CATALOG,
    getRequiredSignupPrompt,
} = require('../helpers/promptCatalog')

const REQUIRED_SIGNUP_PROMPT = getRequiredSignupPrompt()

const REQUIRED_SIGNUP_ANSWERS = [
    'peppa pig and i will not be explaining any further ✋.',
    'pineapple on pizza is elite and i will die on this hill.',
    'night showers only. morning showers feel illegal.',
    'i unironically love grocery store sushi.',
    'cold pizza for breakfast is a lifestyle.',
    'i talk to my plants and they talk back.',
    'the correct way to eat cereal is dry, milk on the side.',
    'i will defend a 10pm bedtime like it is a personal brand.',
    'matching socks are overrated. chaos is character.',
    'i rewatch the same comfort show every rainy week.',
    'gas station snacks hit harder than fancy restaurants.',
    'i alphabetize my spices and i am not sorry.',
    'walking pads while watching reality tv is peak adulthood.',
    'i believe in leaving one dish in the sink as a treat.',
    'airports are the best place to people-watch for free.',
    'i will always choose the window seat, no debate.',
    'hot take: early morning Target runs are a spiritual practice.',
]

const OPTIONAL_PROMPT_ANSWERS = {
    'home-vibe': [
        'quiet mornings, shared playlists, and zero sink drama.',
        'cozy lamps, clean counters, and weekend farmers markets.',
        'plants everywhere and a standing invite for tea.',
    ],
    'green-flag': [
        'someone who texts before having people over.',
        'they refill what they finish — including coffee.',
        'they communicate about chores without making it weird.',
    ],
    'always-share': [
        'my leftover takeout and the aux cord.',
        'good thrift finds and honest apartment reviews.',
        'my charger, my snacks, and my favorite hike spots.',
    ],
    'sunday-ritual': [
        'farmers market haul, then a long walk with headphones.',
        'pancakes, a messy apartment reset, and one good movie.',
        'slow coffee and zero plans until noon.',
    ],
}

function hashString(value) {
    let hash = 0
    for (let i = 0; i < value.length; i += 1) {
        hash = (hash * 31 + value.charCodeAt(i)) >>> 0
    }
    return hash
}

function buildSeedPrompts(email) {
    const hash = hashString(email)
    const required = getRequiredSignupPrompt()
    const prompts = [
        {
            id: required.id,
            emoji: required.emoji,
            prompt: required.prompt,
            answer: REQUIRED_SIGNUP_ANSWERS[hash % REQUIRED_SIGNUP_ANSWERS.length],
        },
    ]

    // ~half of seed users also get a second optional prompt for feed variety.
    if (hash % 2 === 0) {
        const optionals = PROMPT_CATALOG.filter((entry) => !entry.required)
        const optional = optionals[hash % optionals.length]
        const answers = OPTIONAL_PROMPT_ANSWERS[optional.id] || [
            'still figuring this one out.',
        ]
        prompts.push({
            id: optional.id,
            emoji: optional.emoji,
            prompt: optional.prompt,
            answer: answers[hash % answers.length],
        })
    }

    return prompts
}

function seedIsVerified(email) {
    // Deterministic ~50% so re-seeds stay stable across runs.
    return hashString(`verified:${email}`) % 2 === 0
}

function seedHandleFromEmail(email) {
    return email
        .split('@')[0]
        .replace(/^seed\./, '')
        .replace(/\./g, '_')
        .toLowerCase()
}

/** Deterministic social links for feed mockup icons (every seed user gets IG + TikTok). */
function buildSeedSocials(email) {
    const handle = seedHandleFromEmail(email)
    const hash = hashString(`socials:${email}`)
    const socials = {
        instagram: `https://instagram.com/${handle}.padpal`,
        tiktok: `https://www.tiktok.com/@${handle}.padpal`,
    }

    // Mix of X presence so not every card shows all three icons.
    if (hash % 3 !== 0) {
        socials.twitter = `https://x.com/${handle}_padpal`
    }

    return socials
}

/**
 * Deterministically pick ~rate of emails (stable shuffle by hash) for Pinterest boards.
 * @param {string[]} emails
 * @param {number} [rate=0.8]
 * @returns {Set<string>}
 */
function selectSeedEmailsForPinterest(emails, rate = 0.8) {
    const sorted = [...emails].sort((a, b) => {
        const diff =
            hashString(`pinterest:pick:${a}`) - hashString(`pinterest:pick:${b}`)
        return diff || a.localeCompare(b)
    })
    const count = Math.round(emails.length * rate)
    return new Set(sorted.slice(0, count))
}

/**
 * Pick a board URL for a seed email, or null when that user is in the ~20% without one.
 * @param {string} email
 * @param {Set<string>} selectedEmails
 * @returns {string|null}
 */
function pickSeedPinterestBoardUrl(email, selectedEmails) {
    if (!selectedEmails.has(email)) return null
    const index =
        hashString(`pinterest:board:${email}`) % SEED_PINTEREST_BOARD_URLS.length
    return SEED_PINTEREST_BOARD_URLS[index]
}

async function loadSeedPinterestBoard(url) {
    if (seedPinterestBoardCache.has(url)) {
        return seedPinterestBoardCache.get(url)
    }
    const board = await loadPinterestBoard(url)
    seedPinterestBoardCache.set(url, board)
    return board
}

const seedProfiles = [
    {
        email: 'seed.alice@padpal.dev',
        name: 'Alice',
        phone: '5550101001',
        gender: 'Woman',
        genderPreferences: ['Men', 'Women'],
        age: birthdayFromAge(24),
        agePreferences: [{ min: 22, max: 30 }],
        budget: [{ min: 1200, max: 1800 }],
        city: [CITY],
        leaseType: ['Monthly', 'Sublease'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Very Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['Cooking', 'Hiking', 'Movies'],
        bio: 'Grad student looking for a quiet roommate near UCLA.',
        images: portraitUrls('Woman', 1),
    },
    {
        email: 'seed.brian@padpal.dev',
        name: 'Brian',
        phone: '5550101002',
        gender: 'Man',
        genderPreferences: ['Women', 'Men'],
        age: birthdayFromAge(27),
        agePreferences: [{ min: 23, max: 32 }],
        budget: [{ min: 1400, max: 2000 }],
        city: [CITY],
        leaseType: ['Annual', 'Monthly'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: "Don't care",
        smokerPreferences: "Don't care",
        guestPreferences: 'Very Often',
        hobbies: ['Gym', 'Video Games', 'Cooking'],
        bio: 'Software engineer, early career, loves hosting game nights.',
        images: portraitUrls('Man', 1),
    },
    {
        email: 'seed.carmen@padpal.dev',
        name: 'Carmen',
        phone: '5550101003',
        gender: 'Woman',
        genderPreferences: ['Women', 'Non binary'],
        age: birthdayFromAge(29),
        agePreferences: [{ min: 25, max: 35 }],
        budget: [{ min: 1600, max: 2200 }],
        city: [CITY],
        leaseType: ['Monthly'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Very Important',
        petPreferences: 'Yes',
        smokerPreferences: 'No',
        guestPreferences: 'Never',
        hobbies: ['Fashion', 'Makeup', 'Movies'],
        bio: 'Creative director with a small dog. Needs a pet-friendly place.',
        images: portraitUrls('Woman', 4),
    },
    {
        email: 'seed.david@padpal.dev',
        name: 'David',
        phone: '5550101004',
        gender: 'Man',
        genderPreferences: ['Women'],
        age: birthdayFromAge(31),
        agePreferences: [{ min: 26, max: 36 }],
        budget: [{ min: 1800, max: 2400 }],
        city: [CITY],
        leaseType: ['Annual'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['Hiking', 'Gym', 'Cooking'],
        bio: 'Product manager relocating to LA for work.',
        images: portraitUrls('Man', 4),
    },
    {
        email: 'seed.elena@padpal.dev',
        name: 'Elena',
        phone: '5550101005',
        gender: 'Non binary',
        genderPreferences: ['Men', 'Women', 'Non binary'],
        age: birthdayFromAge(26),
        agePreferences: [{ min: 22, max: 32 }],
        budget: [{ min: 1300, max: 1900 }],
        city: [CITY],
        leaseType: ['Sublease', 'Monthly'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Not Important',
        petPreferences: "Don't care",
        smokerPreferences: "Don't care",
        guestPreferences: 'Very Often',
        hobbies: ['Video Games', 'Movies', 'Fashion'],
        bio: 'Freelance designer looking for a flexible sublease downtown.',
        images: portraitUrls('Woman', 7),
    },
    {
        email: 'seed.frank@padpal.dev',
        name: 'Frank',
        phone: '5550101006',
        gender: 'Man',
        genderPreferences: ['Men', 'Women'],
        age: birthdayFromAge(23),
        agePreferences: [{ min: 21, max: 28 }],
        budget: [{ min: 1100, max: 1700 }],
        city: [CITY],
        leaseType: ['Monthly'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Very Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Never',
        hobbies: ['Gym', 'Hiking', 'Cooking'],
        bio: 'Nursing student seeking a clean, quiet apartment share.',
        images: portraitUrls('Man', 7),
    },
    {
        email: 'seed.gina@padpal.dev',
        name: 'Gina',
        phone: '5550101007',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        age: birthdayFromAge(22),
        agePreferences: [{ min: 20, max: 30 }],
        budget: [{ min: 2800, max: 3700 }],
        city: [CITY],
        leaseType: ['Monthly', 'Annual'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['👗 Fashion', '💄 Makeup', 'Movies'],
        bio: 'Stylist in West LA looking for a roommate who keeps things tidy.',
        images: portraitUrls('Woman', 10),
    },
    {
        email: 'seed.hannah@padpal.dev',
        name: 'Hannah',
        phone: '5550101008',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: birthdayFromAge(25),
        agePreferences: [{ min: 22, max: 32 }],
        budget: [{ min: 3000, max: 3800 }],
        city: [CITY],
        leaseType: ['Annual'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['💄 Makeup', 'Cooking', 'Hiking'],
        bio: 'Marketing coordinator, early riser, loves brunch spots in Silver Lake.',
        images: portraitUrls('Woman', 13),
    },
    {
        email: 'seed.isabel@padpal.dev',
        name: 'Isabel',
        phone: '5550101009',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        age: birthdayFromAge(28),
        agePreferences: [{ min: 24, max: 35 }],
        budget: [{ min: 2600, max: 3600 }],
        city: [CITY],
        leaseType: ['Monthly'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Very Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Never',
        hobbies: ['👗 Fashion', 'Gym', 'Movies'],
        bio: 'Film production assistant seeking a calm home base near Hollywood.',
        images: portraitUrls('Woman', 16),
    },
    {
        email: 'seed.jade@padpal.dev',
        name: 'Jade',
        phone: '5550101010',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: birthdayFromAge(21),
        agePreferences: [{ min: 19, max: 28 }],
        budget: [{ min: 2400, max: 3500 }],
        city: [CITY],
        leaseType: ['Monthly', 'Annual'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['👗 Fashion', '💄 Makeup', 'Video Games'],
        bio: 'USC senior studying design. Quiet during finals week.',
        images: portraitUrls('Woman', 19),
    },
    {
        email: 'seed.kira@padpal.dev',
        name: 'Kira',
        phone: '5550101011',
        gender: 'Woman',
        genderPreferences: ['Women', 'Non binary'],
        age: birthdayFromAge(30),
        agePreferences: [{ min: 25, max: 38 }],
        budget: [{ min: 3200, max: 3900 }],
        city: [CITY],
        leaseType: ['Annual', 'Monthly'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['Cooking', '👗 Fashion', 'Hiking'],
        bio: 'Healthcare admin relocating from the Valley. Non-smoker household only.',
        images: portraitUrls('Woman', 22),
    },
    {
        email: 'seed.luna@padpal.dev',
        name: 'Luna',
        phone: '5550101012',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        age: birthdayFromAge(26),
        agePreferences: [{ min: 22, max: 32 }],
        budget: [{ min: 2900, max: 3750 }],
        city: [CITY],
        leaseType: ['Monthly'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Very Often',
        hobbies: ['💄 Makeup', 'Movies', 'Cooking'],
        bio: 'Content creator with a flexible schedule. Down for monthly lease.',
        images: portraitUrls('Woman', 25),
    },
    {
        email: 'seed.maya@padpal.dev',
        name: 'Maya',
        phone: '5550101013',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: birthdayFromAge(24),
        agePreferences: [{ min: 21, max: 30 }],
        budget: [{ min: 2700, max: 3650 }],
        city: [CITY],
        leaseType: ['Monthly', 'Annual'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['👗 Fashion', 'Gym', '💄 Makeup'],
        bio: 'Boutique retail manager. Looking for someone equally into fashion and fitness.',
        images: portraitUrls('Woman', 28),
    },
    {
        email: 'seed.nina@padpal.dev',
        name: 'Nina',
        phone: '5550101014',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        age: birthdayFromAge(27),
        agePreferences: [{ min: 23, max: 34 }],
        budget: [{ min: 3100, max: 3740 }],
        city: [CITY],
        leaseType: ['Annual'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['Hiking', 'Cooking', '👗 Fashion'],
        bio: 'Teacher at an LA charter school. Prefers annual leases when possible.',
        images: portraitUrls('Woman', 31),
    },
    {
        email: 'seed.olivia@padpal.dev',
        name: 'Olivia',
        phone: '5550101015',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: birthdayFromAge(23),
        agePreferences: [{ min: 20, max: 29 }],
        budget: [{ min: 2500, max: 3600 }],
        city: [CITY],
        leaseType: ['Monthly'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Very Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Never',
        hobbies: ['💄 Makeup', '👗 Fashion', 'Movies'],
        bio: 'Grad student at UCLA Anderson. Needs a clean, quiet place to study.',
        images: portraitUrls('Woman', 34),
    },
    {
        email: 'seed.priya@padpal.dev',
        name: 'Priya',
        phone: '5550101016',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        age: birthdayFromAge(29),
        agePreferences: [{ min: 25, max: 36 }],
        budget: [{ min: 3300, max: 3850 }],
        city: [CITY],
        leaseType: ['Monthly', 'Annual'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['Cooking', '💄 Makeup', 'Gym'],
        bio: 'Product designer at a startup. Open to monthly or annual lease.',
        images: portraitUrls('Woman', 37),
    },
    {
        email: 'seed.quinn@padpal.dev',
        name: 'Quinn',
        phone: '5550101017',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: birthdayFromAge(20),
        agePreferences: [{ min: 18, max: 28 }],
        budget: [{ min: 2200, max: 3400 }],
        city: [CITY],
        leaseType: ['Monthly', 'Annual'],
        expectedMoveOut: SEED_MOVE_IN_DATE,
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['👗 Fashion', 'Video Games', '💄 Makeup'],
        bio: 'Community college transfer heading to CSUN. First time living with a roommate.',
        images: portraitUrls('Woman', 40),
    },
].map((profile, index) => ({
    ...profile,
    ...locationFieldsFor(SEED_NEIGHBORHOOD_IDS[index % SEED_NEIGHBORHOOD_IDS.length]),
    ...buildSeedSocials(profile.email),
    prompts: buildSeedPrompts(profile.email),
    isVerified: seedIsVerified(profile.email),
}))

function usernameFromEmail(email) {
    return email.split('@')[0].replace(/\./g, '_')
}

async function upsertSeedUser(profile, options = {}) {
    const { images, ...userFields } = profile
    const selectedEmails =
        options.pinterestEmails ||
        selectSeedEmailsForPinterest(seedProfiles.map((entry) => entry.email))

    let pinterestBoard = profile.pinterestBoard
    if (pinterestBoard === undefined) {
        const boardUrl =
            profile.pinterestBoardUrl !== undefined
                ? profile.pinterestBoardUrl
                : pickSeedPinterestBoardUrl(profile.email, selectedEmails)
        if (boardUrl) {
            try {
                pinterestBoard = await loadSeedPinterestBoard(boardUrl)
            } catch (err) {
                console.warn(
                    `  ! Pinterest board skipped for ${profile.email}: ${err.message}`
                )
                pinterestBoard = null
            }
        } else {
            pinterestBoard = null
        }
    }

    const seedProfile = {
        ...userFields,
        username: profile.username || usernameFromEmail(profile.email),
        isOnboarded: true,
        lastActiveAt: new Date(),
        password: SEED_PASSWORD,
        // Ensure required signup prompt + verification flag land on every upsert.
        prompts: profile.prompts?.length
            ? profile.prompts
            : buildSeedPrompts(profile.email),
        isVerified:
            typeof profile.isVerified === 'boolean'
                ? profile.isVerified
                : seedIsVerified(profile.email),
        ...(profile.instagram || profile.twitter || profile.tiktok
            ? {}
            : buildSeedSocials(profile.email)),
        ...(pinterestBoard ? { pinterestBoard } : {}),
    }

    // Avoid persisting helper-only fields from profile overrides.
    delete seedProfile.pinterestBoardUrl

    let user = await User.findOne({ email: profile.email })

    if (user) {
        user.set(seedProfile)
        await user.save()
        if (!pinterestBoard) {
            await User.updateOne(
                { _id: user._id },
                { $unset: { pinterestBoard: 1 } }
            )
            user = await User.findById(user._id)
        }
    } else {
        user = new User(seedProfile)
        await user.save()
    }

    await Image.deleteMany({ owner: user._id })

    const imageDocs = (images || []).map((url) => ({
        owner: user._id,
        image: url,
    }))
    await Image.insertMany(imageDocs)

    return user
}

async function upsertAllSeedUsers() {
    const seededUsers = []
    const pinterestEmails = selectSeedEmailsForPinterest(
        seedProfiles.map((profile) => profile.email)
    )
    console.log(
        `Assigning Pinterest boards to ${pinterestEmails.size}/${seedProfiles.length} seed users (~80%).`
    )

    for (const profile of seedProfiles) {
        const user = await upsertSeedUser(profile, { pinterestEmails })
        seededUsers.push(user)
        const boardNote = user.pinterestBoard?.url
            ? ` [pinterest: ${user.pinterestBoard.name || user.pinterestBoard.url}]`
            : ''
        console.log(`  ✓ ${user.email}${boardNote}`)
    }

    return seededUsers
}

async function upsertMutualMatch(userAId, userBId) {
    await Match.updateOne(
        { from: userAId, to: userBId },
        { $set: { isAMatch: true } },
        { upsert: true }
    )
    await Match.updateOne(
        { from: userBId, to: userAId },
        { $set: { isAMatch: true } },
        { upsert: true }
    )
}

async function seedHeyabMutualMatches(heyabUser, seededUsers, matchRate = 1) {
    const matchCount = Math.round(seededUsers.length * matchRate)
    const usersToMatch = seededUsers.slice(0, matchCount)

    for (const seedUser of usersToMatch) {
        await upsertMutualMatch(heyabUser._id, seedUser._id)
    }

    return usersToMatch
}

function buildNumberedChatMessages(heyabUserId, otherUser) {
    const messages = []
    const baseDate = new Date()
    baseDate.setHours(baseDate.getHours() - MESSAGES_PER_CHAT)

    for (let n = 1; n <= MESSAGES_PER_CHAT; n++) {
        const fromHeyab = n % 2 === 1
        const date = new Date(baseDate.getTime() + n * 60 * 60 * 1000)

        messages.push({
            message: `[${n}]`,
            from: fromHeyab ? heyabUserId : otherUser._id,
            to: fromHeyab ? otherUser._id : heyabUserId,
            date,
        })
    }

    return messages
}

async function seedHeyabChatMessages(heyabUser, matchedUsers) {
    let totalInserted = 0

    for (const matchedUser of matchedUsers) {
        await Chat.deleteMany({
            $or: [
                { from: heyabUser._id, to: matchedUser._id },
                { from: matchedUser._id, to: heyabUser._id },
            ],
        })

        const messages = buildNumberedChatMessages(heyabUser._id, matchedUser)
        await Chat.insertMany(messages)
        totalInserted += messages.length
    }

    return totalInserted
}

async function clearHeyabOutgoingSwipes(heyabUser, seededUsers) {
    const seedUserIds = seededUsers.map((user) => user._id)
    const result = await Match.deleteMany({
        from: heyabUser._id,
        to: { $in: seedUserIds },
    })
    return result.deletedCount
}

module.exports = {
    SEED_PASSWORD,
    CITY,
    HEYAB_EMAIL,
    REQUIRED_SIGNUP_PROMPT,
    SEED_PINTEREST_BOARD_URLS,
    seedProfiles,
    buildSeedPrompts,
    buildSeedSocials,
    seedIsVerified,
    selectSeedEmailsForPinterest,
    pickSeedPinterestBoardUrl,
    upsertAllSeedUsers,
    seedHeyabMutualMatches,
    seedHeyabChatMessages,
    clearHeyabOutgoingSwipes,
}
