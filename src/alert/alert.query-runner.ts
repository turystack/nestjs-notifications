import type { NotificationAlertQuery } from '@/alert/alert.define.js'

/** One row of an alert source's statement, as the driver hands it out. */
export type NotificationAlertRow = Readonly<Record<string, unknown>>

/**
 * Runs an alert source's statement on the project's database and answers
 * its rows. `/postgresql` implements it on `DatabaseService` of
 * `@turystack/nestjs-database` (`NotificationsPostgresqlModule`); provided
 * under `NOTIFICATION_ALERT_QUERY_RUNNER`.
 */
export interface NotificationAlertQueryRunner {
	execute(
		query: NotificationAlertQuery,
	): Promise<readonly NotificationAlertRow[]>
}
