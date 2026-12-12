module.exports = {
    testEnvironment: 'node',
    testMatch: ['**/tests/**/*.test.js'],
    setupFilesAfterEnv: ['<rootDir>/tests/setup.js'],
    testTimeout: 60000,
    collectCoverageFrom: [
        'helpers/**/*.js',
        'routes/**/*.js',
        'models/**/*.js',
        'api/**/*.js',
        'app.js',
    ],
    coverageThreshold: {
        global: {
            statements: 80,
            branches: 65,
            functions: 85,
            lines: 83,
        },
    },
}
