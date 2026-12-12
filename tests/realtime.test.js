const Ably = require('ably')

jest.mock('ably')

function loadRealtime() {
    let mod
    jest.isolateModules(() => {
        mod = require('../helpers/realtime')
    })
    return mod
}

describe('realtime helper', () => {
    const publish = jest.fn()
    const createTokenRequest = jest.fn()

    beforeEach(() => {
        publish.mockReset().mockResolvedValue(undefined)
        createTokenRequest.mockReset().mockResolvedValue({ keyName: 'k', mac: 'm' })
        Ably.Rest.mockImplementation(() => ({
            channels: { get: jest.fn(() => ({ publish })) },
            auth: { createTokenRequest },
        }))
        process.env.ABLY_API_KEY = 'app.key:secret'
    })

    afterEach(() => {
        delete process.env.ABLY_API_KEY
    })

    it('publishes events to the user channel', async () => {
        const { emitToUser } = loadRealtime()
        await expect(emitToUser('u1', 'new_message', { _id: 'm1' })).resolves.toBe(true)
        expect(publish).toHaveBeenCalledWith('new_message', { _id: 'm1' })
    })

    it('swallows publish failures', async () => {
        publish.mockRejectedValue(new Error('down'))
        const { emitToUser } = loadRealtime()
        await expect(emitToUser('u1', 'new_message', {})).resolves.toBe(false)
    })

    it('limits subscriber tokens to the user channel', async () => {
        const { createSubscriberTokenRequest } = loadRealtime()
        await createSubscriberTokenRequest('u1')
        expect(createTokenRequest).toHaveBeenCalledWith(
            expect.objectContaining({
                clientId: 'u1',
                capability: { 'user:u1': ['subscribe'] },
            })
        )
    })

    it('is a no-op without an API key', async () => {
        delete process.env.ABLY_API_KEY
        const { emitToUser, createSubscriberTokenRequest } = loadRealtime()
        await expect(emitToUser('u1', 'x', {})).resolves.toBe(false)
        await expect(createSubscriberTokenRequest('u1')).resolves.toBeNull()
    })
})
