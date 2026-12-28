import path from 'node:path'

import { defineConfig } from 'vitest/config'

/**
 * End-to-end tests: no mocks, a real Postgres at `TEST_DATABASE_URL`
 * (`postgresql.*.e2e.test.ts`). Kept in its own config so `pnpm test`
 * needs no server.
 */
export default defineConfig({
	cacheDir: path.resolve(__dirname, 'node_modules/.vite'),
	resolve: {
		alias: {
			'@': path.resolve(__dirname, 'src'),
		},
		dedupe: [
			'@nestjs/common',
			'@nestjs/core',
			'drizzle-orm',
			'zod',
		],
	},
	test: {
		fileParallelism: false,
		include: [
			'**/*.e2e.test.ts',
		],
		root: './src',
		server: {
			deps: {
				inline: [
					/@turystack\/nestjs-(config|context|database|events|logger)/,
				],
			},
		},
		setupFiles: [
			'../vitest.setup.ts',
		],
		testTimeout: 30_000,
	},
})
