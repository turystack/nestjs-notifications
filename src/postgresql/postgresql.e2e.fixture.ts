/**
 * The Postgres the e2e tests run on (`pnpm services:up`). Without one they
 * fail: a suite that skips itself reads as one that passed.
 */
export const E2E_DATABASE_URL =
	process.env.TEST_DATABASE_URL ??
	'postgres://turystack:turystack@localhost:5442/turystack_test'
