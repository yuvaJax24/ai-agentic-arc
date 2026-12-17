import { defineConfig } from 'vitest/config'

// Only our unit tests; never the generated suites under .runs/.
export default defineConfig({ test: { include: ['src/**/*.test.ts'] } })
