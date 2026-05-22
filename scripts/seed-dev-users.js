require('dotenv').config()

const mongoose = require('mongoose')
const User = require('../models/userModels')
const Image = require('../models/imageModels')

const SEED_PASSWORD = 'SeedPass123!'
const CITY = 'Los Angeles, California'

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
    for (const profile of seedProfiles) {
        const user = await upsertSeedUser(profile)
        seeded.push(user.email)
        console.log(`  ✓ ${user.email}`)
    }

    console.log(`\nSeeded ${seeded.length} users in ${CITY}.`)
    console.log(`Password for all seed accounts: ${SEED_PASSWORD}`)
    console.log('\nLog in with any seed email above, then open /feed to swipe.\n')

    await mongoose.disconnect()
}

seedDevUsers().catch((error) => {
    console.error(error)
    process.exit(1)
})
