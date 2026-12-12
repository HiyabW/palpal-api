/**
 * @fileoverview KAN-166: the AASA route that lets shared profile links open the iOS app.
 */
const request = require('supertest')
const { app } = require('../app')

const PATH = '/.well-known/apple-app-site-association'
const ENV_KEYS = ['SSO_APPLE_ENABLED', 'APPLE_TEAM_ID', 'APPLE_BUNDLE_ID']

describe('KAN-166 apple-app-site-association', () => {
    const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

    beforeEach(() => {
        ENV_KEYS.forEach((key) => delete process.env[key])
    })

    afterAll(() => {
        for (const key of ENV_KEYS) {
            if (previous[key] === undefined) delete process.env[key]
            else process.env[key] = previous[key]
        }
    })

    test('404s while the Apple flag is off, even with a Team ID', async () => {
        process.env.APPLE_TEAM_ID = 'ABCDE12345'
        await request(app).get(PATH).expect(404)
    })

    test('404s when the flag is on but no Team ID is set', async () => {
        process.env.SSO_APPLE_ENABLED = '1'
        await request(app).get(PATH).expect(404)
    })

    test('serves JSON for /viewProfile once the flag and Team ID are set', async () => {
        process.env.SSO_APPLE_ENABLED = 'true'
        process.env.APPLE_TEAM_ID = ' ABCDE12345 '
        const res = await request(app).get(PATH).expect(200)
        expect(res.headers['content-type']).toMatch(/^application\/json/)
        expect(res.body).toEqual({
            applinks: {
                details: [
                    {
                        appIDs: ['ABCDE12345.com.padpal.app'],
                        components: [{ '/': '/viewProfile', comment: 'Shared profile links' }],
                    },
                ],
            },
        })
    })

    test('uses APPLE_BUNDLE_ID when set', async () => {
        process.env.SSO_APPLE_ENABLED = '1'
        process.env.APPLE_TEAM_ID = 'ABCDE12345'
        process.env.APPLE_BUNDLE_ID = 'com.padpal.beta'
        const res = await request(app).get(PATH).expect(200)
        expect(res.body.applinks.details[0].appIDs).toEqual(['ABCDE12345.com.padpal.beta'])
    })
})
