require('dotenv').config()

const mongoose = require('mongoose')
const User = require('../models/userModels')
const Image = require('../models/imageModels')
const Match = require('../models/matchModels')
const Chat = require('../models/chatModels')

const SEED_PASSWORD = 'SeedPass123!'
const CITY = 'Los Angeles, California'
const HEYAB_EMAIL = 'heyabw@gmail.com'
const MUTUAL_MATCH_RATE = 1
const MESSAGES_PER_CHAT = 70

const PLACEHOLDER_IMAGES = [
    'https://placehold.co/600x800/e8eef5/334155?text=PadPal+1',
    'https://placehold.co/600x800/e8eef5/334155?text=PadPal+2',
    'https://placehold.co/600x800/e8eef5/334155?text=PadPal+3',
]

function birthdayFromAge(age) {
    const date = new Date()
    date.setFullYear(date.getFullYear() - age)
    date.setMonth(6)
    date.setDate(15)
    return date
}

function moveByDate(monthsFromNow) {
    const date = new Date()
    date.setMonth(date.getMonth() + monthsFromNow)
    date.setDate(1)
    return date
}

function moveWithinDays(daysFromNow) {
    const date = new Date()
    date.setDate(date.getDate() + daysFromNow)
    return date
}

const seedProfiles = [
    {
        email: 'seed.alice@padpal.dev',
        name: 'Alice Chen',
        phone: '5550101001',
        gender: 'Woman',
        genderPreferences: ['Men', 'Women'],
        age: birthdayFromAge(24),
        agePreferences: [{ min: 22, max: 30 }],
        budget: [{ min: 1200, max: 1800 }],
        city: [CITY],
        leaseType: ['Monthly', 'Sublease'],
        expectedMoveOut: moveByDate(2),
        cleanlinessPreferences: 'Very Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['Cooking', 'Hiking', 'Movies'],
        bio: 'Grad student looking for a quiet roommate near UCLA.',
    },
    {
        email: 'seed.brian@padpal.dev',
        name: 'Brian Ortiz',
        phone: '5550101002',
        gender: 'Man',
        genderPreferences: ['Women', 'Men'],
        age: birthdayFromAge(27),
        agePreferences: [{ min: 23, max: 32 }],
        budget: [{ min: 1400, max: 2000 }],
        city: [CITY],
        leaseType: ['Annual', 'Monthly'],
        expectedMoveOut: moveByDate(2),
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: "Don't care",
        smokerPreferences: "Don't care",
        guestPreferences: 'Very Often',
        hobbies: ['Gym', 'Video Games', 'Cooking'],
        bio: 'Software engineer, early career, loves hosting game nights.',
    },
    {
        email: 'seed.carmen@padpal.dev',
        name: 'Carmen Reyes',
        phone: '5550101003',
        gender: 'Woman',
        genderPreferences: ['Women', 'Non binary'],
        age: birthdayFromAge(29),
        agePreferences: [{ min: 25, max: 35 }],
        budget: [{ min: 1600, max: 2200 }],
        city: [CITY],
        leaseType: ['Monthly'],
        expectedMoveOut: moveByDate(3),
        cleanlinessPreferences: 'Very Important',
        petPreferences: 'Yes',
        smokerPreferences: 'No',
        guestPreferences: 'Never',
        hobbies: ['Fashion', 'Makeup', 'Movies'],
        bio: 'Creative director with a small dog. Needs a pet-friendly place.',
    },
    {
        email: 'seed.david@padpal.dev',
        name: 'David Kim',
        phone: '5550101004',
        gender: 'Man',
        genderPreferences: ['Women'],
        age: birthdayFromAge(31),
        agePreferences: [{ min: 26, max: 36 }],
        budget: [{ min: 1800, max: 2400 }],
        city: [CITY],
        leaseType: ['Annual'],
        expectedMoveOut: moveByDate(2),
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['Hiking', 'Gym', 'Cooking'],
        bio: 'Product manager relocating to LA for work.',
    },
    {
        email: 'seed.elena@padpal.dev',
        name: 'Elena Brooks',
        phone: '5550101005',
        gender: 'Non binary',
        genderPreferences: ['Men', 'Women', 'Non binary'],
        age: birthdayFromAge(26),
        agePreferences: [{ min: 22, max: 32 }],
        budget: [{ min: 1300, max: 1900 }],
        city: [CITY],
        leaseType: ['Sublease', 'Monthly'],
        expectedMoveOut: moveByDate(4),
        cleanlinessPreferences: 'Not Important',
        petPreferences: "Don't care",
        smokerPreferences: "Don't care",
        guestPreferences: 'Very Often',
        hobbies: ['Video Games', 'Movies', 'Fashion'],
        bio: 'Freelance designer looking for a flexible sublease downtown.',
    },
    {
        email: 'seed.frank@padpal.dev',
        name: 'Frank Nguyen',
        phone: '5550101006',
        gender: 'Man',
        genderPreferences: ['Men', 'Women'],
        age: birthdayFromAge(23),
        agePreferences: [{ min: 21, max: 28 }],
        budget: [{ min: 1100, max: 1700 }],
        city: [CITY],
        leaseType: ['Monthly'],
        expectedMoveOut: moveByDate(2),
        cleanlinessPreferences: 'Very Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Never',
        hobbies: ['Gym', 'Hiking', 'Cooking'],
        bio: 'Nursing student seeking a clean, quiet apartment share.',
    },
    // Feed candidates for heyabw@gmail.com: Woman, Los Angeles, future move-out
    {
        email: 'seed.gina@padpal.dev',
        name: 'Gina Martinez',
        phone: '5550101007',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        age: birthdayFromAge(22),
        agePreferences: [{ min: 20, max: 30 }],
        budget: [{ min: 2800, max: 3700 }],
        city: [CITY],
        leaseType: ['Monthly', 'Annual'],
        expectedMoveOut: moveWithinDays(7),
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['👗 Fashion', '💄 Makeup', 'Movies'],
        bio: 'Stylist in West LA looking for a roommate who keeps things tidy.',
    },
    {
        email: 'seed.hannah@padpal.dev',
        name: 'Hannah Park',
        phone: '5550101008',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: birthdayFromAge(25),
        agePreferences: [{ min: 22, max: 32 }],
        budget: [{ min: 3000, max: 3800 }],
        city: [CITY],
        leaseType: ['Annual'],
        expectedMoveOut: moveWithinDays(7),
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['💄 Makeup', 'Cooking', 'Hiking'],
        bio: 'Marketing coordinator, early riser, loves brunch spots in Silver Lake.',
    },
    {
        email: 'seed.isabel@padpal.dev',
        name: 'Isabel Torres',
        phone: '5550101009',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        age: birthdayFromAge(28),
        agePreferences: [{ min: 24, max: 35 }],
        budget: [{ min: 2600, max: 3600 }],
        city: [CITY],
        leaseType: ['Monthly'],
        expectedMoveOut: moveByDate(1),
        cleanlinessPreferences: 'Very Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Never',
        hobbies: ['👗 Fashion', 'Gym', 'Movies'],
        bio: 'Film production assistant seeking a calm home base near Hollywood.',
    },
    {
        email: 'seed.jade@padpal.dev',
        name: 'Jade Williams',
        phone: '5550101010',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: birthdayFromAge(21),
        agePreferences: [{ min: 19, max: 28 }],
        budget: [{ min: 2400, max: 3500 }],
        city: [CITY],
        leaseType: ['Monthly', 'Annual'],
        expectedMoveOut: moveWithinDays(7),
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['👗 Fashion', '💄 Makeup', 'Video Games'],
        bio: 'USC senior studying design. Quiet during finals week.',
    },
    {
        email: 'seed.kira@padpal.dev',
        name: 'Kira Okafor',
        phone: '5550101011',
        gender: 'Woman',
        genderPreferences: ['Women', 'Non binary'],
        age: birthdayFromAge(30),
        agePreferences: [{ min: 25, max: 38 }],
        budget: [{ min: 3200, max: 3900 }],
        city: [CITY],
        leaseType: ['Annual', 'Monthly'],
        expectedMoveOut: moveWithinDays(7),
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['Cooking', '👗 Fashion', 'Hiking'],
        bio: 'Healthcare admin relocating from the Valley. Non-smoker household only.',
    },
    {
        email: 'seed.luna@padpal.dev',
        name: 'Luna Patel',
        phone: '5550101012',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        age: birthdayFromAge(26),
        agePreferences: [{ min: 22, max: 32 }],
        budget: [{ min: 2900, max: 3750 }],
        city: [CITY],
        leaseType: ['Monthly'],
        expectedMoveOut: moveWithinDays(7),
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Very Often',
        hobbies: ['💄 Makeup', 'Movies', 'Cooking'],
        bio: 'Content creator with a flexible schedule. Down for monthly lease.',
    },
    {
        email: 'seed.maya@padpal.dev',
        name: 'Maya Johnson',
        phone: '5550101013',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: birthdayFromAge(24),
        agePreferences: [{ min: 21, max: 30 }],
        budget: [{ min: 2700, max: 3650 }],
        city: [CITY],
        leaseType: ['Monthly', 'Annual'],
        expectedMoveOut: moveWithinDays(7),
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['👗 Fashion', 'Gym', '💄 Makeup'],
        bio: 'Boutique retail manager. Looking for someone equally into fashion and fitness.',
    },
    {
        email: 'seed.nina@padpal.dev',
        name: 'Nina Alvarez',
        phone: '5550101014',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        age: birthdayFromAge(27),
        agePreferences: [{ min: 23, max: 34 }],
        budget: [{ min: 3100, max: 3740 }],
        city: [CITY],
        leaseType: ['Annual'],
        expectedMoveOut: moveWithinDays(7),
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['Hiking', 'Cooking', '👗 Fashion'],
        bio: 'Teacher at an LA charter school. Prefers annual leases when possible.',
    },
    {
        email: 'seed.olivia@padpal.dev',
        name: 'Olivia Chen',
        phone: '5550101015',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: birthdayFromAge(23),
        agePreferences: [{ min: 20, max: 29 }],
        budget: [{ min: 2500, max: 3600 }],
        city: [CITY],
        leaseType: ['Monthly'],
        expectedMoveOut: moveByDate(1),
        cleanlinessPreferences: 'Very Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Never',
        hobbies: ['💄 Makeup', '👗 Fashion', 'Movies'],
        bio: 'Grad student at UCLA Anderson. Needs a clean, quiet place to study.',
    },
    {
        email: 'seed.priya@padpal.dev',
        name: 'Priya Sharma',
        phone: '5550101016',
        gender: 'Woman',
        genderPreferences: ['Women', 'Men'],
        age: birthdayFromAge(29),
        agePreferences: [{ min: 25, max: 36 }],
        budget: [{ min: 3300, max: 3850 }],
        city: [CITY],
        leaseType: ['Monthly', 'Annual'],
        expectedMoveOut: moveWithinDays(7),
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['Cooking', '💄 Makeup', 'Gym'],
        bio: 'Product designer at a startup. Open to monthly or annual lease.',
    },
    {
        email: 'seed.quinn@padpal.dev',
        name: 'Quinn Foster',
        phone: '5550101017',
        gender: 'Woman',
        genderPreferences: ['Women'],
        age: birthdayFromAge(20),
        agePreferences: [{ min: 18, max: 28 }],
        budget: [{ min: 2200, max: 3400 }],
        city: [CITY],
        leaseType: ['Monthly', 'Annual'],
        expectedMoveOut: moveWithinDays(7),
        cleanlinessPreferences: 'Somewhat Important',
        petPreferences: 'No',
        smokerPreferences: 'No',
        guestPreferences: 'Sometimes',
        hobbies: ['👗 Fashion', 'Video Games', '💄 Makeup'],
        bio: 'Community college transfer heading to CSUN. First time living with a roommate.',
    },
]

async function upsertSeedUser(profile) {
    let user = await User.findOne({ email: profile.email })

    if (user) {
        user.set({ ...profile, password: SEED_PASSWORD })
        await user.save()
    } else {
        user = new User({ ...profile, password: SEED_PASSWORD })
        await user.save()
    }

    await Image.deleteMany({ owner: user._id })

    const imageDocs = PLACEHOLDER_IMAGES.map((url) => ({
        owner: user._id,
        image: url,
    }))
    await Image.insertMany(imageDocs)

    return user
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

async function seedHeyabMutualMatches(heyabUser, seededUsers) {
    const matchCount = Math.round(seededUsers.length * MUTUAL_MATCH_RATE)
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

async function seedDevUsers() {
    if (!process.env.MONGODB_URI) {
        console.error('MONGODB_URI is not set. Add it to palpal-api/.env before running this script.')
        process.exit(1)
    }

    console.log('Connecting to MongoDB...')
    await mongoose.connect(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 5000,
    })

    const seeded = []
    const seededUsers = []
    for (const profile of seedProfiles) {
        const user = await upsertSeedUser(profile)
        seeded.push(user.email)
        seededUsers.push(user)
        console.log(`  ✓ ${user.email}`)
    }

    console.log(`\nSeeded ${seeded.length} users in ${CITY}.`)

    const heyabUser = await User.findOne({ email: HEYAB_EMAIL })
    if (heyabUser) {
        const matchedUsers = await seedHeyabMutualMatches(heyabUser, seededUsers)
        console.log(
            `Pre-matched ${matchedUsers.length}/${seededUsers.length} seed users with ${HEYAB_EMAIL} (${Math.round(MUTUAL_MATCH_RATE * 100)}%).`
        )

        const messageCount = await seedHeyabChatMessages(heyabUser, matchedUsers)
        console.log(
            `Seeded ${messageCount} chat messages (${MESSAGES_PER_CHAT} per match) between ${HEYAB_EMAIL} and each matched user.`
        )
    } else {
        console.log(`\nSkipped pre-matches: ${HEYAB_EMAIL} not found in the database.`)
    }

    console.log(`Password for all seed accounts: ${SEED_PASSWORD}`)
    console.log('\nLog in with any seed email above, then open /feed to swipe.\n')

    await mongoose.disconnect()
}

seedDevUsers().catch((error) => {
    console.error(error)
    process.exit(1)
})
