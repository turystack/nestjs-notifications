import path from 'node:path'

import { defineConfig } from 'vitest/config'

export default defineConfig({
	// Vitest's root is `src`, and Vite writes its cache to `<root>/node_modules`.
	// Left alone that puts a `node_modules` directory inside the source tree,
	// which is both noise in a diff and a module-resolution root anything under
	// `src` would find first.
	cacheDir: path.resolve(__dirname, 'node_modules/.vite'),
	resolve: {
		alias: {
			'@': path.resolve(__dirname, 'src'),
		},
		// `@turystack/nestjs-http` is linked from its own folder: one Nest for both.
		dedupe: [
			'@nestjs/common',
			'@nestjs/core',
		],
	},
	test: {
		coverage: {
			exclude: [
				'**/*.test.ts',
				'**/*.test.tsx',
				'**/*.fixture.ts',
				'**/*.fixture.tsx',
				'**/index.ts',
			],
			include: [
				'**/*.ts',
				'**/*.tsx',
			],
			reportsDirectory: '../coverage',
			thresholds: {
				branches: 85,
				functions: 85,
				lines: 85,
				perFile: true,
				statements: 85,
			},
		},
		// End-to-end tests need a real Postgres and run through
		// vitest.e2e.config.ts, so `pnpm test` needs no server.
		exclude: [
			'**/node_modules/**',
			'**/*.e2e.test.ts',
		],
		include: [
			'**/*.test.ts',
			'**/*.test.tsx',
		],
		root: './src',
		setupFiles: [
			'../vitest.setup.ts',
		],
	},
})
