const request = require('supertest')
const { app } = require('../app')
const {
    authHeader,
    clearDb,
    registerAndLogin,
    slimSurvey,
    startTestDb,
    stopTestDb,
} = require('./helpers')
const {
    PROMPT_CATALOG,
    REQUIRED_SIGNUP_PROMPT_ID,
    getRequiredSignupPrompt,
    hasRequiredSignupPrompt,
    normalizePromptAnswers,
} = require('../helpers/promptCatalog')

describe('KAN-66 prompt catalog + required signup prompt', () => {
    beforeAll(async () => {
        await startTestDb()
    })

    afterAll(async () => {
        await stopTestDb()
    })

    beforeEach(async () => {
        await clearDb()
    })

    test('GET /auth/prompt-catalog returns ~5 funny prompts including required signup', async () => {
        const res = await request(app).get('/auth/prompt-catalog').expect(200)

        expect(Array.isArray(res.body.prompts)).toBe(true)
        expect(res.body.prompts.length).toBe(5)
        expect(res.body.prompts.length).toBe(PROMPT_CATALOG.length)

        const required = res.body.prompts.filter((p) => p.required)
        expect(required).toHaveLength(1)
        expect(required[0].id).toBe(REQUIRED_SIGNUP_PROMPT_ID)
        expect(required[0].prompt).toBe('My biggest hear me out...')
        expect(required[0].emoji).toBe('🌶️')

        for (const entry of res.body.prompts) {
            expect(entry).toEqual(
                expect.objectContaining({
                    id: expect.any(String),
                    prompt: expect.any(String),
                    emoji: expect.any(String),
                    required: expect.any(Boolean),
                })
            )
        }
    })

    test('slim onboarding without required prompt does not mark onboarded', async () => {
        const user = await registerAndLogin(app)
        const { prompts: _omit, ...slimWithoutPrompt } = slimSurvey

        const surveyRes = await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send(slimWithoutPrompt)
            .expect(200)

        expect(surveyRes.body.isOnboarded).toBe(false)

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.isOnboarded).toBe(false)
    })

    test('slim onboarding with required prompt marks onboarded and stores prompts', async () => {
        const user = await registerAndLogin(app)
        const required = getRequiredSignupPrompt()

        const surveyRes = await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({
                ...slimSurvey,
                prompts: [
                    {
                        prompt: required.prompt,
                        answer: 'peppa pig and i will not be explaining any further ✋.',
                        emoji: required.emoji,
                    },
                ],
            })
            .expect(200)

        expect(surveyRes.body.isOnboarded).toBe(true)

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.isOnboarded).toBe(true)
        expect(me.body.user.prompts).toEqual([
            expect.objectContaining({
                prompt: required.prompt,
                emoji: required.emoji,
                answer: expect.stringMatching(/peppa pig/i),
            }),
        ])
    })

    test('survey rejects unknown prompts and empty answers', async () => {
        const user = await registerAndLogin(app)
        const required = getRequiredSignupPrompt()

        const unknown = await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({
                prompts: [
                    {
                        prompt: required.prompt,
                        answer: 'valid required answer',
                    },
                    {
                        prompt: 'Not a real catalog prompt',
                        answer: 'nope',
                    },
                ],
            })
            .expect(400)

        expect(unknown.body.error.message).toMatch(/catalog|unknown|prompt/i)

        const empty = await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({
                prompts: [
                    {
                        prompt: required.prompt,
                        answer: '   ',
                    },
                ],
            })
            .expect(400)

        expect(empty.body.error.message).toMatch(/answer|empty|prompt/i)
    })

    test('survey rejects more prompts than the catalog allows', async () => {
        const user = await registerAndLogin(app)

        const tooMany = PROMPT_CATALOG.map((entry, index) => ({
            prompt: entry.prompt,
            answer: `answer ${index}`,
            emoji: entry.emoji,
        }))
        tooMany.push({
            prompt: PROMPT_CATALOG[0].prompt,
            answer: 'duplicate overflow',
        })

        const res = await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({ prompts: tooMany })
            .expect(400)

        expect(res.body.error.message).toMatch(
            /max|too many|catalog|limit|less than or equal|5 items/i
        )
    })

    test('user can save additional catalog answers after signup', async () => {
        const user = await registerAndLogin(app)
        const required = getRequiredSignupPrompt()
        const optional = PROMPT_CATALOG.find((p) => !p.required)

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({
                ...slimSurvey,
                prompts: [
                    {
                        prompt: required.prompt,
                        answer: 'cold pizza forever',
                    },
                ],
            })
            .expect(200)

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({
                prompts: [
                    {
                        prompt: required.prompt,
                        answer: 'cold pizza forever',
                    },
                    {
                        prompt: optional.prompt,
                        answer: 'quiet mornings and shared playlists',
                        emoji: optional.emoji,
                    },
                ],
            })
            .expect(200)

        const profile = await request(app)
            .post('/feed/getUser')
            .set(authHeader(user.accessToken))
            .send({})
            .expect(200)

        expect(profile.body.user.prompts).toHaveLength(2)
        expect(hasRequiredSignupPrompt(profile.body.user)).toBe(true)
        expect(profile.body.user.prompts.map((p) => p.prompt)).toEqual(
            expect.arrayContaining([required.prompt, optional.prompt])
        )
    })

    test('normalizePromptAnswers fills emoji from catalog', () => {
        const required = getRequiredSignupPrompt()
        const normalized = normalizePromptAnswers([
            { prompt: required.prompt, answer: 'hello' },
        ])
        expect(normalized[0].emoji).toBe(required.emoji)
        expect(normalized[0].id).toBe(required.id)
    })

    test('authenticated user can link Instagram via survey and read it from /me', async () => {
        const user = await registerAndLogin(app)
        const ig = 'https://instagram.com/demo.padpal'

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({
                ...slimSurvey,
                instagram: ig,
                twitter: 'https://x.com/demo_padpal',
                tiktok: '',
            })
            .expect(200)

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.instagram).toBe(ig)
        expect(me.body.user.twitter).toBe('https://x.com/demo_padpal')
        expect(me.body.user.tiktok).toBe('')
    })
})
