jest.mock('twilio', () => {
    const verifications = { create: jest.fn() }
    const verificationChecks = { create: jest.fn() }
    const client = { verify: { v2: { services: () => ({ verifications, verificationChecks }) } } }
    const factory = () => client
    factory.verifications = verifications
    factory.verificationChecks = verificationChecks
    return factory
})

const twilio = require('twilio')
const {
    MOCK_CODE,
    checkPhoneVerification,
    clearMockCodes,
    normalizePhoneDigits,
    sendPhoneVerification,
    toE164,
} = require('../helpers/phoneVerify')

const ENV_KEYS = [
    'NODE_ENV',
    'TWILIO_VERIFY_MOCK',
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_VERIFY_SERVICE_SID',
]
const savedEnv = {}

/**
 * Switches the helper to real Twilio mode with fake credentials.
 */
function useTwilio() {
    process.env.NODE_ENV = 'development'
    delete process.env.TWILIO_VERIFY_MOCK
    process.env.TWILIO_ACCOUNT_SID = 'AC_test'
    process.env.TWILIO_AUTH_TOKEN = 'token'
    process.env.TWILIO_VERIFY_SERVICE_SID = 'VA_test'
}

beforeEach(() => {
    ENV_KEYS.forEach((key) => {
        savedEnv[key] = process.env[key]
    })
    clearMockCodes()
    twilio.verifications.create.mockReset()
    twilio.verificationChecks.create.mockReset()
})

afterEach(() => {
    ENV_KEYS.forEach((key) => {
        if (savedEnv[key] === undefined) delete process.env[key]
        else process.env[key] = savedEnv[key]
    })
})

describe('phone number formats', () => {
    test.each([
        ['(555) 555-0100', '+15555550100'],
        ['1 555 555 0100', '+15555550100'],
        ['+44 20 7946 0958', '+442079460958'],
    ])('toE164(%p) is %p', (input, expected) => {
        expect(toE164(input)).toBe(expected)
    })

    test('toE164 rejects short numbers with 400', () => {
        expect(() => toE164('555-0100')).toThrow(expect.objectContaining({ status: 400 }))
    })

    test('normalizePhoneDigits drops a leading US 1', () => {
        expect(normalizePhoneDigits('+1 (555) 555-0100')).toBe('5555550100')
        expect(normalizePhoneDigits('555.555.0100')).toBe('5555550100')
    })
})

describe('mock verifier (tests and unconfigured dev)', () => {
    test('accepts the mock code once', async () => {
        // Arrange
        await expect(sendPhoneVerification('5555550100')).resolves.toEqual({
            to: '+15555550100',
            status: 'pending',
            mock: true,
        })

        // Act + Assert
        await expect(checkPhoneVerification('5555550100', '111111')).rejects.toThrow(
            'Invalid verification code'
        )
        await expect(checkPhoneVerification('5555550100', ` ${MOCK_CODE} `)).resolves.toMatchObject({
            status: 'approved',
        })
        await expect(checkPhoneVerification('5555550100', MOCK_CODE)).rejects.toThrow(
            'Code expired. Request a new one.'
        )
    })

    test('rejects codes that are not 4-10 digits before checking', async () => {
        await expect(checkPhoneVerification('5555550100', 'abc')).rejects.toMatchObject({
            status: 400,
            message: 'Enter the verification code from your SMS',
        })
    })

    test('refuses to fake verification in production without Twilio', async () => {
        process.env.NODE_ENV = 'production'
        process.env.TWILIO_VERIFY_MOCK = '1'
        delete process.env.TWILIO_ACCOUNT_SID

        await expect(sendPhoneVerification('5555550100')).rejects.toMatchObject({ status: 503 })
        await expect(checkPhoneVerification('5555550100', MOCK_CODE)).rejects.toMatchObject({
            status: 503,
        })
    })
})

describe('Twilio verifier', () => {
    beforeEach(useTwilio)

    test('sends an SMS verification to the E.164 number', async () => {
        twilio.verifications.create.mockResolvedValue({ status: 'pending' })

        await expect(sendPhoneVerification('5555550100')).resolves.toEqual({
            to: '+15555550100',
            status: 'pending',
        })
        expect(twilio.verifications.create).toHaveBeenCalledWith({
            to: '+15555550100',
            channel: 'sms',
        })
    })

    test('maps a Twilio send failure to its status, or 502', async () => {
        twilio.verifications.create.mockRejectedValueOnce(
            Object.assign(new Error('Too many requests'), { status: 429 })
        )
        await expect(sendPhoneVerification('5555550100')).rejects.toMatchObject({
            status: 429,
            message: 'Too many requests',
        })

        twilio.verifications.create.mockRejectedValueOnce(new Error('socket hang up'))
        await expect(sendPhoneVerification('5555550100')).rejects.toMatchObject({ status: 502 })
    })

    test('approves an approved check', async () => {
        twilio.verificationChecks.create.mockResolvedValue({ status: 'approved' })

        await expect(checkPhoneVerification('5555550100', '123456')).resolves.toEqual({
            to: '+15555550100',
            status: 'approved',
        })
    })

    test.each([
        ['a pending check', () => Promise.resolve({ status: 'pending' })],
        ['a Twilio 400', () => Promise.reject(Object.assign(new Error('bad'), { status: 400 }))],
    ])('treats %s as an invalid code', async (_label, outcome) => {
        twilio.verificationChecks.create.mockImplementation(outcome)

        await expect(checkPhoneVerification('5555550100', '123456')).rejects.toMatchObject({
            status: 400,
            message: 'Invalid verification code',
        })
    })

    test('maps other check failures to 502', async () => {
        twilio.verificationChecks.create.mockRejectedValue(new Error('upstream down'))

        await expect(checkPhoneVerification('5555550100', '123456')).rejects.toMatchObject({
            status: 502,
            message: 'upstream down',
        })
    })
})
