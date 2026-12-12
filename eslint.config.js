/**
 * @fileoverview ESLint flat config: base rules for all code plus the padpal-lint
 * JSDoc rules, enforced as errors on every path listed in DOCUMENTED.
 */
const js = require('@eslint/js')
const jsdoc = require('eslint-plugin-jsdoc')
const globals = require('globals')

const DOCUMENTED = ['helpers/**/*.js', 'routes/**/*.js', 'models/**/*.js', 'api/**/*.js', 'app.js']

const strictJsdocRules = {
    'jsdoc/require-file-overview': 'error',
    'jsdoc/require-jsdoc': [
        'error',
        {
            require: {
                FunctionDeclaration: true,
                MethodDefinition: true,
                ClassDeclaration: true,
                ArrowFunctionExpression: false,
                FunctionExpression: false,
            },
            contexts: [
                'VariableDeclarator > ArrowFunctionExpression',
                'VariableDeclarator > FunctionExpression',
            ],
        },
    ],
    'jsdoc/require-description': 'error',
    'jsdoc/require-param': ['error', { checkDestructured: false }],
    'jsdoc/require-param-description': 'error',
    'jsdoc/require-returns': 'error',
    'jsdoc/require-returns-description': 'error',
}

module.exports = [
    { ignores: ['node_modules/**', 'coverage/**', 'docs/**'] },
    js.configs.recommended,
    {
        languageOptions: {
            ecmaVersion: 2023,
            sourceType: 'commonjs',
            globals: { ...globals.node },
        },
        rules: {
            'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
        },
    },
    {
        files: ['tests/**/*.js'],
        languageOptions: { globals: { ...globals.jest } },
    },
    {
        files: ['**/*.js'],
        plugins: { jsdoc },
        settings: { jsdoc: { tagNamePreference: { file: 'fileoverview' } } },
        rules: {
            ...jsdoc.configs['flat/recommended'].rules,
            'jsdoc/require-jsdoc': 'off',
            'jsdoc/require-param-type': 'off',
            'jsdoc/require-returns-type': 'off',
            'jsdoc/require-property-type': 'off',
            'jsdoc/require-throws-type': 'off',
            'jsdoc/require-param': ['warn', { checkDestructured: false }],
            'jsdoc/check-param-names': ['warn', { checkDestructured: false }],
        },
    },
    ...(DOCUMENTED.length ? [{ files: DOCUMENTED, rules: strictJsdocRules }] : []),
]
