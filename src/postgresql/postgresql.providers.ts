import { type DynamicModule, Module, type Provider } from '@nestjs/common'

import {
	NOTIFICATION_ALERT_QUERY_RUNNER,
	NOTIFICATION_DELIVERY_STORE,
	NOTIFICATION_INBOX_STORE,
	NOTIFICATION_PREFERENCE_STORE,
	NOTIFICATION_PUSH_DEVICE_STORE,
} from '@/notifications.constants.js'

import { PostgresqlNotificationAlertQueryRunner } from '@/postgresql/postgresql.alert-query-runner.js'
import { PostgresqlNotificationDeliveryStore } from '@/postgresql/postgresql.delivery.store.js'
import { PostgresqlNotificationInboxStore } from '@/postgresql/postgresql.inbox.store.js'
import { PostgresqlNotificationPreferenceStore } from '@/postgresql/postgresql.preference.store.js'
import { PostgresqlNotificationPushDeviceStore } from '@/postgresql/postgresql.push-device.store.js'

/**
 * The four PostgreSQL stores and the alert query runner, each also under
 * its token — what
 * `NotificationsModule` looks up across the app on first use. Spread them
 * into a module's `providers`, or import {@link NotificationsPostgresqlModule}.
 */
export function notificationPostgresqlProviders(): Provider[] {
	return [
		PostgresqlNotificationAlertQueryRunner,
		PostgresqlNotificationDeliveryStore,
		PostgresqlNotificationInboxStore,
		PostgresqlNotificationPreferenceStore,
		PostgresqlNotificationPushDeviceStore,
		{
			provide: NOTIFICATION_ALERT_QUERY_RUNNER,
			useExisting: PostgresqlNotificationAlertQueryRunner,
		},
		{
			provide: NOTIFICATION_DELIVERY_STORE,
			useExisting: PostgresqlNotificationDeliveryStore,
		},
		{
			provide: NOTIFICATION_INBOX_STORE,
			useExisting: PostgresqlNotificationInboxStore,
		},
		{
			provide: NOTIFICATION_PREFERENCE_STORE,
			useExisting: PostgresqlNotificationPreferenceStore,
		},
		{
			provide: NOTIFICATION_PUSH_DEVICE_STORE,
			useExisting: PostgresqlNotificationPushDeviceStore,
		},
	]
}

/**
 * The stores on the project's `notification*` tables and the runner of
 * the alert sources' statements, bound to their tokens. Import it once, in the API and in the workers, beside
 * `DatabaseModule` (which provides the repositories) and
 * `NotificationsModule.forRoot`.
 *
 * @example
 * ```ts
 * @Module({ imports: [DatabaseModule.register(…), NotificationsPostgresqlModule.register(), AcmeNotificationsModule] })
 * ```
 */
@Module({})
export class NotificationsPostgresqlModule {
	static register(): DynamicModule {
		const providers = notificationPostgresqlProviders()

		return {
			exports: providers,
			module: NotificationsPostgresqlModule,
			providers,
		}
	}
}
