/**
 * The PostgreSQL stores, behind their own entry point: importing it asks
 * `DatabaseModule` for the repositories of the `notification*` tables, and
 * a project on the in-memory stores must neither declare those tables nor
 * install `@turystack/nestjs-database`.
 *
 * @example
 * ```ts
 * import {
 *   notificationTables,
 *   NotificationsPostgresqlModule,
 * } from '@turystack/nestjs-notifications/postgresql'
 * ```
 */
export {
	NOTIFICATION_DELIVERY_TABLE,
	NOTIFICATION_ID_PREFIXES,
	NOTIFICATION_PREFERENCE_TABLE,
	NOTIFICATION_PUSH_DEVICE_TABLE,
	NOTIFICATION_TABLE,
	notificationTables,
} from '@/postgresql/notification.tables.js'
export { PostgresqlNotificationAlertQueryRunner } from '@/postgresql/postgresql.alert-query-runner.js'
export { PostgresqlNotificationDeliveryStore } from '@/postgresql/postgresql.delivery.store.js'
export { PostgresqlNotificationInboxStore } from '@/postgresql/postgresql.inbox.store.js'
export { PostgresqlNotificationPreferenceStore } from '@/postgresql/postgresql.preference.store.js'
export {
	NotificationsPostgresqlModule,
	notificationPostgresqlProviders,
} from '@/postgresql/postgresql.providers.js'
export { PostgresqlNotificationPushDeviceStore } from '@/postgresql/postgresql.push-device.store.js'
