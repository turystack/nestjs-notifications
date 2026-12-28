import 'reflect-metadata'

import { Test } from '@nestjs/testing'
import { DatabaseService } from '@turystack/nestjs-database'
import { sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'

import { PostgresqlNotificationAlertQueryRunner } from '@/postgresql/postgresql.alert-query-runner.js'

describe('PostgresqlNotificationAlertQueryRunner', () => {
	it("runs the source's own statement on the connection in flight and answers its rows", async () => {
		const rows = [
			{
				alert_id: 'billing.invoice_past_due',
				subject_id: 'inv_1',
			},
		]
		const pool = {
			execute: vi.fn(),
		}
		const transaction = {
			execute: vi.fn(async () => ({
				rowCount: 1,
				rows,
			})),
		}
		const database: {
			raw: unknown
		} = {
			raw: pool,
		}
		const app = await Test.createTestingModule({
			providers: [
				PostgresqlNotificationAlertQueryRunner,
				{
					provide: DatabaseService,
					useValue: database,
				},
			],
		}).compile()
		const query = sql`select ${'inv_1'} as subject_id`

		database.raw = transaction

		expect(
			await app.get(PostgresqlNotificationAlertQueryRunner).execute(query),
		).toBe(rows)
		expect(transaction.execute).toHaveBeenCalledExactlyOnceWith(query)
		expect(pool.execute).not.toHaveBeenCalled()
	})
})
