const {
    signAccessToken,
    signSocketToken,
    verifySocketToken,
} = require('../helpers/jwtHelper')

describe('socket tokens', () => {
    const userId = '64b000000000000000000001'

    it('round-trips the user id', async () => {
        await expect(verifySocketToken(signSocketToken(userId))).resolves.toBe(userId)
    })

    it('rejects a regular access token', async () => {
        const accessToken = await signAccessToken(userId)
        await expect(verifySocketToken(accessToken)).rejects.toThrow()
    })
})
