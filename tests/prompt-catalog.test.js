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

    test('GET /auth/prompt-catalog returns ~5 funny prompts (none hard-required)', async () => {
        const res = await request(app).get('/auth/prompt-catalog').expect(200)

        expect(Array.isArray(res.body.prompts)).toBe(true)
        expect(res.body.prompts.length).toBe(5)
        expect(res.body.prompts.length).toBe(PROMPT_CATALOG.length)
        expect(res.body.requiredPromptId).toBe(REQUIRED_SIGNUP_PROMPT_ID)
        expect(res.body.prompts.every((p) => p.required === false)).toBe(true)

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

    test('slim onboarding without any prompt does not mark onboarded', async () => {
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

    test('slim onboarding with any catalog prompt marks onboarded', async () => {
        const user = await registerAndLogin(app)
        const optional = PROMPT_CATALOG.find((p) => p.id !== REQUIRED_SIGNUP_PROMPT_ID)

        const surveyRes = await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({
                ...slimSurvey,
                prompts: [
                    {
                        id: optional.id,
                        prompt: optional.prompt,
                        answer: 'quiet mornings and shared playlists',
                        emoji: optional.emoji,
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
                id: optional.id,
                prompt: optional.prompt,
                answer: expect.stringMatching(/quiet mornings/i),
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

    test('survey rejects more than 3 prompt answers', async () => {
        const user = await registerAndLogin(app)

        const tooMany = PROMPT_CATALOG.slice(0, 4).map((entry, index) => ({
            prompt: entry.prompt,
            answer: `answer ${index}`,
            emoji: entry.emoji,
        }))

        const res = await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({ prompts: tooMany })
            .expect(400)

        expect(res.body.error.message).toMatch(
            /max|too many|3|limit|less than or equal/i
        )
    })

    test('survey rejects empty prompts array', async () => {
        const user = await registerAndLogin(app)

        const res = await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({ prompts: [] })
            .expect(400)

        expect(res.body.error.message).toMatch(/1|at least|min|empty|prompt/i)
    })

    test('user can save additional catalog answers after signup', async () => {
        const user = await registerAndLogin(app)
        const first = PROMPT_CATALOG[0]
        const second = PROMPT_CATALOG[1]

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({
                ...slimSurvey,
                prompts: [
                    {
                        prompt: first.prompt,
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
                        prompt: first.prompt,
                        answer: 'cold pizza forever',
                    },
                    {
                        prompt: second.prompt,
                        answer: 'quiet mornings and shared playlists',
                        emoji: second.emoji,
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
            expect.arrayContaining([first.prompt, second.prompt])
        )
    })

    test('normalizePromptAnswers fills emoji from catalog', () => {
        const entry = getRequiredSignupPrompt()
        const normalized = normalizePromptAnswers([
            { prompt: entry.prompt, answer: 'hello' },
        ])
        expect(normalized[0].emoji).toBe(entry.emoji)
        expect(normalized[0].id).toBe(entry.id)
    })

    test('survey ignores client-supplied social URL fields (OAuth-only)', async () => {
        const user = await registerAndLogin(app)

        await request(app)
            .post('/auth/survey')
            .set(authHeader(user.accessToken))
            .send({
                ...slimSurvey,
                bio: 'from survey',
                instagram: 'https://instagram.com/demo.padpal',
                twitter: 'https://x.com/demo_padpal',
                tiktok: '',
            })
            .expect(200)

        const me = await request(app)
            .get('/auth/me')
            .set(authHeader(user.accessToken))
            .expect(200)

        expect(me.body.user.instagram || '').toBe('')
        expect(me.body.user.twitter || '').toBe('')
        expect(me.body.user.tiktok || '').toBe('')
        expect(me.body.user.socialConnections).toEqual({
            instagram: null,
            twitter: null,
            tiktok: null,
        })
    })
})
