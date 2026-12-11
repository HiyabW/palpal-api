const mongoose = require('mongoose')
const { MongoMemoryServer } = require('mongodb-memory-server')
const request = require('supertest')
const { buildPublicUrl } = require('../helpers/storage')

let mongoServer

async function startTestDb() {
    mongoServer = await MongoMemoryServer.create()
    const uri = mongoServer.getUri()
    await mongoose.connect(uri)
    return uri
}

async function stopTestDb() {
    await mongoose.disconnect()
    if (mongoServer) {
        await mongoServer.stop()
        mongoServer = null
    }
}

async function clearDb() {
    const collections = mongoose.connection.collections
    for (const key of Object.keys(collections)) {
        await collections[key].deleteMany({})
    }
}

function photoUrlFor(userId) {
    return buildPublicUrl(`profiles/${userId}/test-photo.jpg`)
}

async function registerAndLogin(app, overrides = {}) {
    const email = overrides.email || `user_${Date.now()}_${Math.random().toString(16).slice(2)}@test.com`
    const password = overrides.password || 'testpass'
    const registerRes = await request(app)
        .post('/auth/register')
        .send({
            email,
            password,
            phone: overrides.phone || '5551234567',
            name: overrides.name || 'Test User',
        })
        .expect(200)

    const accessToken = registerRes.headers['set-cookie']
        ?.find((cookie) => cookie.startsWith('accessToken='))
        ?.split(';')[0]
        ?.split('=')[1]

    return {
        id: registerRes.body.id,
        email,
        password,
        accessToken,
        cookie: registerRes.headers['set-cookie'],
    }
}

function authHeader(accessToken) {
    return { Authorization: `Bearer ${accessToken}` }
}

const { getRequiredSignupPrompt } = require('../helpers/promptCatalog')

const requiredSignupPrompt = getRequiredSignupPrompt()

const slimSurvey = {
    username: 'testuser',
    phone: '5551234567',
    age: '2000-01-15',
    gender: 'Woman',
    genderPreferences: ['Men'],
    agePreferences: [{ min: 21, max: 40 }],
    budget: [{ min: 1000, max: 2500 }],
    city: ['Los Angeles'],
    roomsMode: 'fill',
    expectedMoveOut: '2027-06-01T00:00:00.000Z',
    moveInFlexibilityMonths: 2,
    prompts: [
        {
            id: requiredSignupPrompt.id,
            emoji: requiredSignupPrompt.emoji,
            prompt: requiredSignupPrompt.prompt,
            answer: 'peppa pig and i will not be explaining any further ✋.',
        },
    ],
}

module.exports = {
    authHeader,
    clearDb,
    photoUrlFor,
    registerAndLogin,
    slimSurvey,
    startTestDb,
    stopTestDb,
}
