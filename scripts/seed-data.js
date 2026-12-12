const User = require('../models/userModels')
const {
    ensureNeighborhoodsSeeded,
    listNeighborhoods,
    locationFieldsFor,
} = require('../helpers/neighborhoods')
const Image = require('../models/imageModels')
const Match = require('../models/matchModels')
const Chat = require('../models/chatModels')
const { loadPinterestBoard } = require('../helpers/pinterestBoard')
const {
    MAX_PROFILE_PHOTOS,
    MAX_PROFILE_PROMPTS,
    MIN_PROFILE_PHOTOS,
    MIN_PROFILE_PROMPTS,
} = require('../helpers/profileLimits')

const SEED_PASSWORD = 'SeedPass123!'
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
    return Array.from({ length: count }, (_, i) => {
        const idx = ((startIdx + i) % 100 + 100) % 100
        return `https://randomuser.me/api/portraits/${base}/${idx}.jpg`
    })
}

function birthdayFromAge(age) {
    const date = new Date()
    date.setFullYear(date.getFullYear() - age)
    date.setMonth(6)
    date.setDate(15)
    return date
}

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

/** Some cards show a single photo; others show a full set of three. */
function seedPhotoCount(email) {
    return hashString(`photos:${email}`) % 2 === 0
        ? MIN_PROFILE_PHOTOS
        : MAX_PROFILE_PHOTOS
}

/** Preferred move-in date somewhere in calendar year 2027 (UTC). */
function seedMoveInDate(email) {
    const hash = hashString(`movein:${email}`)
    const month = hash % 12
    const day = 1 + (hash % 28)
    return new Date(Date.UTC(2027, month, day))
}

/** ± months flexibility around preferred move-in (0–6, skewed toward some flexibility). */
function seedMoveInFlexibility(email) {
    const options = [0, 1, 1, 2, 2, 2, 3, 3, 4, 6]
    return options[hashString(`moveflex:${email}`) % options.length]
}

/** Deterministic pick from the current available neighborhood options. */
function pickSeedNeighborhoodId(email, neighborhoods = listNeighborhoods()) {
    const ids = neighborhoods.map((neighborhood) => neighborhood.id)
    if (!ids.length) {
        throw new Error('No neighborhood options available for seeding')
    }
    return ids[hashString(`neighborhood:${email}`) % ids.length]
}

function buildSeedPrompts(email) {
    const hash = hashString(email)
    const count =
        MIN_PROFILE_PROMPTS +
        (hashString(`prompts:${email}`) %
            (MAX_PROFILE_PROMPTS - MIN_PROFILE_PROMPTS + 1))
    const required = getRequiredSignupPrompt()
    const prompts = [
        {
            id: required.id,
            emoji: required.emoji,
            prompt: required.prompt,
            answer: REQUIRED_SIGNUP_ANSWERS[hash % REQUIRED_SIGNUP_ANSWERS.length],
        },
    ]

    const optionals = PROMPT_CATALOG.filter((entry) => entry.id !== required.id).sort(
        (a, b) => {
            const diff =
                hashString(`prompt-pick:${email}:${a.id}`) -
                hashString(`prompt-pick:${email}:${b.id}`)
            return diff || a.id.localeCompare(b.id)
        }
    )

    for (let i = 0; i < count - 1 && i < optionals.length; i += 1) {
        const optional = optionals[i]
        const answers = OPTIONAL_PROMPT_ANSWERS[optional.id] || [
            'still figuring this one out.',
        ]
        prompts.push({
            id: optional.id,
            emoji: optional.emoji,
            prompt: optional.prompt,
            answer: answers[(hash + i) % answers.length],
        })
    }

    return prompts.slice(0, MAX_PROFILE_PROMPTS)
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

const SEED_USER_COUNT = 100

/** Hand-tuned bios kept for the original named seed accounts. */
const SEED_CORE_PERSONAS = [
    {
        slug: 'alice',
        name: 'Alice',
        gender: 'Woman',
        genderPreferences: ['Men', 'Women'],
        ageYears: 24,
        bio: 'Grad student looking for a quiet roommate near UCLA.',
        hobbies: ['Cooking', 'Hiking', 'Movies'],
    },
    {
        slug: 'brian',
        name: 'Brian',
        gender: 'Man',
        genderPreferences: ['Women', 'Men'],
        ageYears: 27,
        bio: 'Software engineer, early career, loves hosting game nights.',
        hobbies: ['Gym', 'Video Games', 'Cooking'],
    },
    {
        slug: 'carmen',
        name: 'Carmen',
        gender: 'Woman',
        genderPreferences: ['Women', 'Non binary'],
        ageYears: 29,
        bio: 'Creative director with a small dog. Needs a pet-friendly place.',
        hobbies: ['Fashion', 'Makeup', 'Movies'],
    },
    {
        slug: 'david',
        name: 'David',
        gender: 'Man',
        genderPreferences: ['Women'],
        ageYears: 31,
        bio: 'Product manager relocating to LA for work.',
        hobbies: ['Hiking', 'Gym', 'Cooking'],
    },
    {
        slug: 'elena',
        name: 'Elena',
        gender: 'Non binary',
        genderPreferences: ['Men', 'Women', 'Non binary'],
        ageYears: 26,
        bio: 'Freelance designer looking for a flexible sublease downtown.',
        hobbies: ['Video Games', 'Movies', 'Fashion'],
    },
    {
        slug: 'frank',
        name: 'Frank',
        gender: 'Man',
        genderPreferences: ['Men', 'Women'],
        ageYears: 23,
        bio: 'Nursing student seeking a clean, quiet apartment share.',
        hobbies: ['Gym', 'Hiking', 'Cooking'],
    },
    {
        slug: 'gina',
        name: 'Gina',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        ageYears: 22,
        bio: 'Stylist in West LA looking for a roommate who keeps things tidy.',
        hobbies: ['👗 Fashion', '💄 Makeup', 'Movies'],
    },
    {
        slug: 'hannah',
        name: 'Hannah',
        gender: 'Woman',
        genderPreferences: ['Women'],
        ageYears: 25,
        bio: 'Marketing coordinator, early riser, loves brunch spots in Silver Lake.',
        hobbies: ['💄 Makeup', 'Cooking', 'Hiking'],
    },
    {
        slug: 'isabel',
        name: 'Isabel',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        ageYears: 28,
        bio: 'Film production assistant seeking a calm home base near Hollywood.',
        hobbies: ['👗 Fashion', 'Gym', 'Movies'],
    },
    {
        slug: 'jade',
        name: 'Jade',
        gender: 'Woman',
        genderPreferences: ['Women'],
        ageYears: 21,
        bio: 'USC senior studying design. Quiet during finals week.',
        hobbies: ['👗 Fashion', '💄 Makeup', 'Video Games'],
    },
    {
        slug: 'kira',
        name: 'Kira',
        gender: 'Woman',
        genderPreferences: ['Women', 'Non binary'],
        ageYears: 30,
        bio: 'Healthcare admin relocating from the Valley. Non-smoker household only.',
        hobbies: ['Cooking', '👗 Fashion', 'Hiking'],
    },
    {
        slug: 'luna',
        name: 'Luna',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        ageYears: 26,
        bio: 'Content creator with a flexible schedule. Down for monthly lease.',
        hobbies: ['💄 Makeup', 'Movies', 'Cooking'],
    },
    {
        slug: 'maya',
        name: 'Maya',
        gender: 'Woman',
        genderPreferences: ['Women'],
        ageYears: 24,
        bio: 'Boutique retail manager. Looking for someone equally into fashion and fitness.',
        hobbies: ['👗 Fashion', 'Gym', '💄 Makeup'],
    },
    {
        slug: 'nina',
        name: 'Nina',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        ageYears: 27,
        bio: 'Teacher at an LA charter school. Prefers annual leases when possible.',
        hobbies: ['Hiking', 'Cooking', '👗 Fashion'],
    },
    {
        slug: 'olivia',
        name: 'Olivia',
        gender: 'Woman',
        genderPreferences: ['Women'],
        ageYears: 23,
        bio: 'Grad student at UCLA Anderson. Needs a clean, quiet place to study.',
        hobbies: ['💄 Makeup', '👗 Fashion', 'Movies'],
    },
    {
        slug: 'priya',
        name: 'Priya',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        ageYears: 29,
        bio: 'Product designer at a startup. Open to monthly or annual lease.',
        hobbies: ['Cooking', '💄 Makeup', 'Gym'],
    },
    {
        slug: 'quinn',
        name: 'Quinn',
        gender: 'Woman',
        genderPreferences: ['Women'],
        ageYears: 20,
        bio: 'Community college transfer heading to CSUN. First time living with a roommate.',
        hobbies: ['👗 Fashion', 'Video Games', '💄 Makeup'],
    },
]

const SEED_EXTRA_PERSONAS = [
    { slug: 'ria', name: 'Ria', gender: 'Woman' },
    { slug: 'sam', name: 'Sam', gender: 'Non binary' },
    { slug: 'tara', name: 'Tara', gender: 'Woman' },
    { slug: 'uma', name: 'Uma', gender: 'Woman' },
    { slug: 'victor', name: 'Victor', gender: 'Man' },
    { slug: 'wren', name: 'Wren', gender: 'Non binary' },
    { slug: 'xavier', name: 'Xavier', gender: 'Man' },
    { slug: 'yara', name: 'Yara', gender: 'Woman' },
    { slug: 'zoe', name: 'Zoe', gender: 'Woman' },
    { slug: 'adrian', name: 'Adrian', gender: 'Man' },
    { slug: 'blair', name: 'Blair', gender: 'Non binary' },
    { slug: 'celeste', name: 'Celeste', gender: 'Woman' },
    { slug: 'diego', name: 'Diego', gender: 'Man' },
    { slug: 'eden', name: 'Eden', gender: 'Woman' },
    { slug: 'felix', name: 'Felix', gender: 'Man' },
    { slug: 'gwen', name: 'Gwen', gender: 'Woman' },
    { slug: 'harper', name: 'Harper', gender: 'Woman' },
    { slug: 'ivan', name: 'Ivan', gender: 'Man' },
    { slug: 'jordan', name: 'Jordan', gender: 'Non binary' },
    { slug: 'kenji', name: 'Kenji', gender: 'Man' },
    { slug: 'leia', name: 'Leia', gender: 'Woman' },
    { slug: 'miles', name: 'Miles', gender: 'Man' },
    { slug: 'nora', name: 'Nora', gender: 'Woman' },
    { slug: 'omar', name: 'Omar', gender: 'Man' },
    { slug: 'paige', name: 'Paige', gender: 'Woman' },
    { slug: 'reed', name: 'Reed', gender: 'Man' },
    { slug: 'sasha', name: 'Sasha', gender: 'Non binary' },
    { slug: 'tess', name: 'Tess', gender: 'Woman' },
    { slug: 'uri', name: 'Uri', gender: 'Man' },
    { slug: 'vera', name: 'Vera', gender: 'Woman' },
    { slug: 'wade', name: 'Wade', gender: 'Man' },
    { slug: 'xena', name: 'Xena', gender: 'Woman' },
    { slug: 'yasmin', name: 'Yasmin', gender: 'Woman' },
    { slug: 'zane', name: 'Zane', gender: 'Man' },
    { slug: 'aisha', name: 'Aisha', gender: 'Woman' },
    { slug: 'beau', name: 'Beau', gender: 'Man' },
    { slug: 'cara', name: 'Cara', gender: 'Woman' },
    { slug: 'devon', name: 'Devon', gender: 'Non binary' },
    { slug: 'elise', name: 'Elise', gender: 'Woman' },
    { slug: 'finn', name: 'Finn', gender: 'Man' },
    { slug: 'grace', name: 'Grace', gender: 'Woman' },
    { slug: 'hugo', name: 'Hugo', gender: 'Man' },
    { slug: 'iris', name: 'Iris', gender: 'Woman' },
    { slug: 'jules', name: 'Jules', gender: 'Non binary' },
    { slug: 'kai', name: 'Kai', gender: 'Man' },
    { slug: 'lana', name: 'Lana', gender: 'Woman' },
    { slug: 'marco', name: 'Marco', gender: 'Man' },
    { slug: 'nadia', name: 'Nadia', gender: 'Woman' },
    { slug: 'otto', name: 'Otto', gender: 'Man' },
    { slug: 'piper', name: 'Piper', gender: 'Woman' },
    { slug: 'quincy', name: 'Quincy', gender: 'Man' },
    { slug: 'rosa', name: 'Rosa', gender: 'Woman' },
    { slug: 'seth', name: 'Seth', gender: 'Man' },
    { slug: 'talia', name: 'Talia', gender: 'Woman' },
    { slug: 'ulysses', name: 'Ulysses', gender: 'Man' },
    { slug: 'violet', name: 'Violet', gender: 'Woman' },
    { slug: 'wes', name: 'Wes', gender: 'Man' },
    { slug: 'xiomara', name: 'Xiomara', gender: 'Woman' },
    { slug: 'yusef', name: 'Yusef', gender: 'Man' },
    { slug: 'zara', name: 'Zara', gender: 'Woman' },
    { slug: 'amira', name: 'Amira', gender: 'Woman' },
    { slug: 'bodhi', name: 'Bodhi', gender: 'Man' },
    { slug: 'chloe', name: 'Chloe', gender: 'Woman' },
    { slug: 'dante', name: 'Dante', gender: 'Man' },
    { slug: 'emery', name: 'Emery', gender: 'Non binary' },
    { slug: 'freya', name: 'Freya', gender: 'Woman' },
    { slug: 'gabriel', name: 'Gabriel', gender: 'Man' },
    { slug: 'hazel', name: 'Hazel', gender: 'Woman' },
    { slug: 'isaac', name: 'Isaac', gender: 'Man' },
    { slug: 'juniper', name: 'Juniper', gender: 'Woman' },
    { slug: 'knox', name: 'Knox', gender: 'Man' },
    { slug: 'lila', name: 'Lila', gender: 'Woman' },
    { slug: 'mateo', name: 'Mateo', gender: 'Man' },
    { slug: 'noelle', name: 'Noelle', gender: 'Woman' },
    { slug: 'orion', name: 'Orion', gender: 'Man' },
    { slug: 'phoenix', name: 'Phoenix', gender: 'Non binary' },
    { slug: 'remy', name: 'Remy', gender: 'Non binary' },
    { slug: 'sierra', name: 'Sierra', gender: 'Woman' },
    { slug: 'theo', name: 'Theo', gender: 'Man' },
    { slug: 'una', name: 'Una', gender: 'Woman' },
    { slug: 'val', name: 'Val', gender: 'Non binary' },
    { slug: 'wyatt', name: 'Wyatt', gender: 'Man' },
    { slug: 'aya', name: 'Aya', gender: 'Woman' },
]

const HOBBY_POOLS = [
    ['Cooking', 'Hiking', 'Movies'],
    ['Gym', 'Video Games', 'Cooking'],
    ['👗 Fashion', '💄 Makeup', 'Movies'],
    ['Hiking', 'Gym', 'Cooking'],
    ['Video Games', 'Movies', 'Fashion'],
    ['Cooking', '👗 Fashion', 'Hiking'],
    ['💄 Makeup', 'Movies', 'Cooking'],
    ['👗 Fashion', 'Gym', '💄 Makeup'],
    ['Hiking', 'Cooking', '👗 Fashion'],
    ['💄 Makeup', '👗 Fashion', 'Movies'],
]

const BIO_TEMPLATES = [
    (name) => `${name} is new to the area and looking for a respectful roommate.`,
    (name) => `${name} works hybrid and wants a calm place after long days.`,
    (name) => `${name} loves weekend farmers markets and tidy shared kitchens.`,
    (name) => `${name} is finishing school and needs somewhere quiet to study.`,
    (name) => `${name} hosts occasional game nights but keeps weeknights mellow.`,
    (name) => `${name} is relocating for work and open to monthly or annual leases.`,
    (name) => `${name} prefers a clean apartment and clear chore communication.`,
    (name) => `${name} is an early riser looking for a roommate with similar energy.`,
]

const GENDER_PREF_OPTIONS = [
    ['Women'],
    ['Men'],
    ['Women', 'Men'],
    ['Men', 'Women'],
    ['Women', 'Non binary'],
    ['Men', 'Women', 'Non binary'],
]

const CLEANLINESS_OPTIONS = ['Very Important', 'Somewhat Important', 'Not Important']
const YES_NO_OPTIONS = ['Yes', 'No', "Don't care"]
const GUEST_OPTIONS = ['Never', 'Sometimes', 'Very Often']
const LEASE_OPTIONS = [
    ['Monthly'],
    ['Annual'],
    ['Monthly', 'Annual'],
    ['Sublease', 'Monthly'],
    ['Monthly', 'Sublease'],
]

function portraitGender(gender) {
    return gender === 'Man' ? 'Man' : 'Woman'
}

function buildGeneratedPersona(entry, index) {
    const hash = hashString(`persona:${entry.slug}`)
    const ageYears = 20 + (hash % 14)
    const budgetMin = 1100 + (hash % 20) * 100
    return {
        slug: entry.slug,
        name: entry.name,
        gender: entry.gender,
        genderPreferences: GENDER_PREF_OPTIONS[hash % GENDER_PREF_OPTIONS.length],
        ageYears,
        agePreferences: [{ min: Math.max(18, ageYears - 4), max: ageYears + 8 }],
        budget: [{ min: budgetMin, max: budgetMin + 600 + (hash % 5) * 100 }],
        leaseType: LEASE_OPTIONS[hash % LEASE_OPTIONS.length],
        cleanlinessPreferences: CLEANLINESS_OPTIONS[hash % CLEANLINESS_OPTIONS.length],
        petPreferences: YES_NO_OPTIONS[hash % YES_NO_OPTIONS.length],
        smokerPreferences: hash % 4 === 0 ? "Don't care" : 'No',
        guestPreferences: GUEST_OPTIONS[hash % GUEST_OPTIONS.length],
        hobbies: HOBBY_POOLS[hash % HOBBY_POOLS.length],
        bio: BIO_TEMPLATES[hash % BIO_TEMPLATES.length](entry.name),
        portraitStart: (index * 3) % 100,
    }
}

function buildSeedBaseProfiles() {
    const core = SEED_CORE_PERSONAS.map((persona, index) => {
        const hash = hashString(`persona:${persona.slug}`)
        const budgetMin = 1200 + (hash % 22) * 100
        return {
            ...persona,
            agePreferences: [
                {
                    min: Math.max(18, persona.ageYears - 3),
                    max: persona.ageYears + 7,
                },
            ],
            budget: [{ min: budgetMin, max: budgetMin + 700 }],
            leaseType: LEASE_OPTIONS[hash % LEASE_OPTIONS.length],
            cleanlinessPreferences:
                CLEANLINESS_OPTIONS[hash % CLEANLINESS_OPTIONS.length],
            petPreferences: YES_NO_OPTIONS[hash % YES_NO_OPTIONS.length],
            smokerPreferences: hash % 5 === 0 ? "Don't care" : 'No',
            guestPreferences: GUEST_OPTIONS[hash % GUEST_OPTIONS.length],
            portraitStart: (index * 3) % 100,
        }
    })

    const extras = SEED_EXTRA_PERSONAS.map((entry, index) =>
        buildGeneratedPersona(entry, core.length + index)
    )

    const combined = [...core, ...extras]
    if (combined.length < SEED_USER_COUNT) {
        throw new Error(
            `Need ${SEED_USER_COUNT} seed personas, only have ${combined.length}`
        )
    }
    return combined.slice(0, SEED_USER_COUNT)
}

function buildSeedProfiles(neighborhoods = listNeighborhoods()) {
    return buildSeedBaseProfiles().map((persona, index) => {
        const email = `seed.${persona.slug}@padpal.dev`
        const photoCount = seedPhotoCount(email)
        return {
            email,
            name: persona.name,
            phone: String(5550101001 + index),
            gender: persona.gender,
            genderPreferences: persona.genderPreferences,
            age: birthdayFromAge(persona.ageYears),
            agePreferences: persona.agePreferences,
            budget: persona.budget,
            leaseType: persona.leaseType,
            expectedMoveOut: seedMoveInDate(email),
            moveInFlexibilityMonths: seedMoveInFlexibility(email),
            cleanlinessPreferences: persona.cleanlinessPreferences,
            petPreferences: persona.petPreferences,
            smokerPreferences: persona.smokerPreferences,
            guestPreferences: persona.guestPreferences,
            hobbies: persona.hobbies,
            bio: persona.bio,
            images: portraitUrls(
                portraitGender(persona.gender),
                persona.portraitStart,
                photoCount
            ),
            ...locationFieldsFor(pickSeedNeighborhoodId(email, neighborhoods)),
            ...buildSeedSocials(email),
            prompts: buildSeedPrompts(email),
            isVerified: seedIsVerified(email),
        }
    })
}

/** Built at require-time from the in-memory catalog; seed scripts rebuild after DB sync. */
let seedProfiles = buildSeedProfiles()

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

    const imageDocs = (images || []).map((url, imageIndex) => ({
        owner: user._id,
        image: url,
        order: imageIndex,
    }))
    await Image.insertMany(imageDocs)

    return user
}

async function upsertAllSeedUsers() {
    const neighborhoods = await ensureNeighborhoodsSeeded({ force: true })
    seedProfiles = buildSeedProfiles(neighborhoods)
    console.log(
        `Using ${neighborhoods.length} neighborhood options from the database for seed locations.`
    )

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
        const placeNote = user.neighborhood
            ? ` [${user.neighborhood}, ${Array.isArray(user.city) ? user.city[0] : user.city}]`
            : ''
        const boardNote = user.pinterestBoard?.url
            ? ` [pinterest: ${user.pinterestBoard.name || user.pinterestBoard.url}]`
            : ''
        console.log(`  ✓ ${user.email}${placeNote}${boardNote}`)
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

/**
 * Deterministically pick ~rate of emails (stable shuffle by hash) that already liked the owner account.
 * @param {string[]} emails - Seed user emails.
 * @param {number} [rate] - Share to pick, 0.8 by default.
 * @returns {Set<string>} Emails of seed users that like the owner.
 */
function selectSeedEmailsThatLikeHeyab(emails, rate = 0.8) {
    const sorted = [...emails].sort((a, b) => {
        const diff = hashString(`likes:heyab:${a}`) - hashString(`likes:heyab:${b}`)
        return diff || a.localeCompare(b)
    })
    return new Set(sorted.slice(0, Math.round(emails.length * rate)))
}

/**
 * Makes ~rate of seed users swipe right on the owner and removes the rest's swipes on them.
 * Matches existing user swipes by (from, to) whatever their `type`, since older seed rows
 * have no `type` and the unique from_1_to_1 index would reject a second row.
 * @param {object} heyabUser - Owner account document.
 * @param {object[]} seededUsers - Seed user documents.
 * @param {number} [rate] - Share of seed users that like the owner, 0.8 by default.
 * @returns {Promise<number>} Number of seed users that now like the owner.
 */
async function seedIncomingLikesToHeyab(heyabUser, seededUsers, rate = 0.8) {
    const likerEmails = selectSeedEmailsThatLikeHeyab(
        seededUsers.map((user) => user.email),
        rate
    )
    const likers = seededUsers.filter((user) => likerEmails.has(user.email))
    const others = seededUsers.filter((user) => !likerEmails.has(user.email))
    const userSwipe = { type: { $ne: 'listing' } }

    if (likers.length) {
        await Match.bulkWrite(
            likers.map((user) => ({
                updateOne: {
                    filter: { from: user._id, to: heyabUser._id, ...userSwipe },
                    update: {
                        $set: { from: user._id, to: heyabUser._id, type: 'user', isAMatch: true },
                    },
                    upsert: true,
                },
            }))
        )
    }
    await Match.deleteMany({
        from: { $in: others.map((user) => user._id) },
        to: heyabUser._id,
        ...userSwipe,
    })

    return likers.length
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
    HEYAB_EMAIL,
    REQUIRED_SIGNUP_PROMPT,
    SEED_USER_COUNT,
    SEED_PINTEREST_BOARD_URLS,
    get seedProfiles() {
        return seedProfiles
    },
    buildSeedProfiles,
    buildSeedPrompts,
    buildSeedSocials,
    seedIsVerified,
    seedPhotoCount,
    seedMoveInDate,
    seedMoveInFlexibility,
    pickSeedNeighborhoodId,
    selectSeedEmailsForPinterest,
    pickSeedPinterestBoardUrl,
    upsertAllSeedUsers,
    seedHeyabMutualMatches,
    seedHeyabChatMessages,
    clearHeyabOutgoingSwipes,
    selectSeedEmailsThatLikeHeyab,
    seedIncomingLikesToHeyab,
}
