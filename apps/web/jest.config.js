/**
 * Jest only runs the pure logic in src/lib (no React rendering): Next compiles the
 * app with its own bundler, so ts-jest needs a CommonJS-friendly compiler config here
 * instead of the app's "esnext + bundler" one.
 */
module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/src"],
  testRegex: ".*\\.spec\\.ts$",
  transform: {
    "^.+\\.ts$": [
      "ts-jest",
      {
        tsconfig: {
          target: "ES2022",
          module: "commonjs",
          moduleResolution: "node10",
          strict: true,
          esModuleInterop: true,
          skipLibCheck: true,
          types: ["node", "jest"],
        },
      },
    ],
  },
};
