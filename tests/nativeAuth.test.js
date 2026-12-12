const request = require('supertest')
const { app } = require('../app')
const { signAccessToken, signRefreshToken } = require('../helpers/jwtHelper')
const { nativeTokenFields } = require('../helpers/authCookies')

const userId = '64b000000000000000000001'

describe('native bearer auth', () => {
    it('returns tokens only to native clients', () => {
        const tokens = { accessToken: 'a', refreshToken: 'r' }
        const nativeReq = { get: () => 'native' }
        const webReq = { get: () => undefined }
        expect(nativeTokenFields(nativeReq, tokens)).toEqual(tokens)
        expect(nativeTokenFields(webReq, tokens)).toEqual({})
    })

    it('refreshes from a body token for native clients', async () => {
        const refreshToken = await signRefreshToken(userId)
        const res = await request(app)
            .post('/auth/refreshToken')
            .set('X-PadPal-Client', 'native')
            .send({ refreshToken })
        expect(res.status).toBe(200)
        expect(res.body.accessToken).toEqual(expect.any(String))
        expect(res.body.refreshToken).toEqual(expect.any(String))
    })

    it('ignores a body token from web clients', async () => {
        const refreshToken = await signRefreshToken(userId)
        const res = await request(app).post('/auth/refreshToken').send({ refreshToken })
        expect(res.status).toBe(401)
        expect(res.body.accessToken).toBeUndefined()
    })

    it('rejects an invalid refresh token with 401', async () => {
        const res = await request(app)
            .post('/auth/refreshToken')
            .set('X-PadPal-Client', 'native')
            .send({ refreshToken: 'not-a-token' })
        expect(res.status).toBe(401)
        expect(res.body.accessToken).toBeUndefined()
    })

    it('authenticates a bearer access token', async () => {
        const accessToken = await signAccessToken(userId)
        const authed = await request(app)
            .get('/auth/realtimeToken')
            .set('Authorization', `Bearer ${accessToken}`)
        expect(authed.status).not.toBe(401)

        const bad = await request(app)
            .get('/auth/realtimeToken')
            .set('Authorization', 'Bearer not-a-token')
        expect(bad.status).toBe(401)
    })
})
