/** Minimal Jest config for server unit smoke tests. */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/server"],
  testMatch: [
    "<rootDir>/server/test/simple.test.ts",
    "<rootDir>/server/sanitizeUser.test.ts",
    "<rootDir>/server/test/unit/direct-chat-owner-scope.test.ts",
    "<rootDir>/server/test/unit/follower-owner-scope.test.ts",
    "<rootDir>/server/test/unit/direct-chat-ai-args.test.ts",
    "<rootDir>/server/test/unit/generate-ai-response-history.test.ts",
    "<rootDir>/server/test/unit/has-circle-permission.test.ts",
    "<rootDir>/server/test/unit/auth-user-response-fields.test.ts",
    "<rootDir>/server/test/unit/circle-post-user-fields.test.ts",
    "<rootDir>/server/test/unit/public-user-guard.test.ts",
    "<rootDir>/server/test/unit/api-error-handler.test.ts",
    "<rootDir>/server/test/unit/nft-routes-gate.test.ts",
    "<rootDir>/server/test/unit/mint-rate-limit-prune.test.ts",
    "<rootDir>/server/test/unit/session-scoped-queries.test.ts",
    "<rootDir>/server/test/unit/palette-contrast.test.ts",
    "<rootDir>/server/test/unit/palette-picker.test.ts",
  ],
  moduleNameMapper: {
    "^@shared/(.*)$": "<rootDir>/shared/$1",
    "^@/(.*)$": "<rootDir>/client/src/$1",
  },
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        diagnostics: false,
        tsconfig: {
          module: "commonjs",
          jsx: "react-jsx",
          esModuleInterop: true,
          strict: true,
          skipLibCheck: true,
          types: ["jest", "node"],
          baseUrl: ".",
          paths: {
            "@shared/*": ["./shared/*"],
          },
        },
      },
    ],
  },
};
