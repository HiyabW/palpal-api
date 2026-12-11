module.exports = {
  env: {
    node: true,
    es2022: true,
  },
  extends: ["eslint:recommended", "plugin:security/recommended-legacy"],
  parserOptions: {
    ecmaVersion: 2022,
  },
  ignorePatterns: ["node_modules/", "dist/", ".DS_Store"],
  rules: {
    // Express handlers often declare `next` for signature compatibility.
    "no-unused-vars": ["warn", { argsIgnorePattern: "^(_|next)$" }],
    // Very noisy on dynamic Mongo/query object access; CodeQL covers real sinks.
    "security/detect-object-injection": "off",
  },
};
