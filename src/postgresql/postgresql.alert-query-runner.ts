import { Inject, Injectable } from '@nestjs/common'
import { DatabaseService } from '@turystack/nestjs-database'

import type { NotificationAlertQuery } from '@/alert/alert.define.js'
import type {
	NotificationAlertQueryRunner,
	NotificationAlertRow,
} from '@/alert/alert.query-runner.js'

/** What `DatabaseService.raw` is on PostgreSQL, as far as this runner uses it. */
type PostgresqlClient = {
	execute(query: unknown): Promise<{
		rows: readonly NotificationAlertRow[]
	}>
}

/** What the runner reads of the project's database. */
type RawDatabase = Pick<DatabaseService, 'raw'>

/**
 * Runs an alert source's statement on the project's PostgreSQL connection:
 * `DatabaseService.raw.execute(sql)` of `@turystack/nestjs-database` —
 * the drizzle client, on the transaction in flight when there is one — and
 * answers its rows. The statement is the source's `sql` template, so the
 * scope's values travel as bound parameters.
 */
@Injectable()
export class PostgresqlNotificationAlertQueryRunner
	implements NotificationAlertQueryRunner
{
	constructor(
		@Inject(DatabaseService)
		private readonly databaseService: RawDatabase,
	) {}

	async execute(
		query: NotificationAlertQuery,
	): Promise<readonly NotificationAlertRow[]> {
		const client = this.databaseService.raw as unknown as PostgresqlClient
		const result = await client.execute(query)

		return result.rows
	}
}
