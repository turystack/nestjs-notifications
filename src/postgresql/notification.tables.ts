import type { createSchemaBuilder } from '@turystack/nestjs-database/postgresql'
// Names drizzle-orm from this package, so the declaration of
// `notificationTables` refers to the project's drizzle-orm, not to a copy
// inside nestjs-database.
import type {} from 'drizzle-orm/pg-core'

import { NOTIFICATION_CHANNELS } from '@/notifications.constants.js'

import type { NotificationDeliveryStatus } from '@/delivery/delivery.store.js'

type SchemaBuilder = ReturnType<typeof createSchemaBuilder>

/** The tables of the `/postgresql` stores, by name. */
export const NOTIFICATION_TABLE = 'notification'
export const NOTIFICATION_DELIVERY_TABLE = 'notification_delivery'
export const NOTIFICATION_PREFERENCE_TABLE = 'notification_preference'
export const NOTIFICATION_PUSH_DEVICE_TABLE = 'notification_push_device'

/** The id prefix of each table (`ntf_…`, `ntd_…`, `ntp_…`, `npd_…`). */
export const NOTIFICATION_ID_PREFIXES = {
	notification: 'ntf',
	notification_delivery: 'ntd',
	notification_preference: 'ntp',
	notification_push_device: 'npd',
} as const

const DELIVERY_STATUSES = [
	'failed',
	'sending',
	'sent',
] as const satisfies readonly NotificationDeliveryStatus[]

const DELIVERY_CHANNEL_VALUES = [
	'email',
	'push',
	'whatsapp',
] as const

const PUSH_PLATFORMS = [
	'apns',
	'fcm',
] as const

/**
 * The four tables of the notifications, as tables of the project's schema.
 * The project owns them: spread them into `defineDatabaseSchema`, and its
 * migrations create them like any other table. This lib ships no migration.
 *
 * - `notification` — the in-app inbox, one row per fact and person
 *   (`key` unique: `<topic>:<user_id>:<identifier>`), the payload of the
 *   moment of `send`; `read_at` and `dismissed_at` are the person's.
 * - `notification_delivery` — one row per e-mail, WhatsApp message or push
 *   (`key` unique: `<channel>:<topic>:<recipient>:<identifier>`): its
 *   status, attempts, the claim's lease and the provider's id.
 * - `notification_preference` — only what a person turned off or on again,
 *   one row per person, organization (null: their own), topic audience
 *   (null: the topics of every app), category and channel — unique with
 *   NULLS NOT DISTINCT, so PostgreSQL 15 or later.
 * - `notification_push_device` — the devices people registered, one row
 *   per platform and token, with the app (`audience`) that registered it; revoked or invalidated, it stays.
 *
 * `notification` also keeps the `organization_id` it belongs to and the
 * `actor_user_id` who caused it, both nullable.
 *
 * `user_id`, `organization_id`, `workspace_id` and `actor_user_id` are
 * text, with no foreign key: the lib does
 * not know the project's tables, and a person's rows outlive nothing here
 * the product does not keep. `is_test` is added by the schema builder.
 *
 * @example
 * ```ts
 * export const databaseSchema = defineDatabaseSchema((schema) => ({
 *   user: schema.table({ … }),
 *   ...notificationTables(schema),
 * }))
 * ```
 */
export function notificationTables(schema: SchemaBuilder) {
	const timestamp = () =>
		schema.timestamp({
			withTimezone: true,
		})

	return {
		notification: schema.table(
			{
				actor_user_id: schema.text(),
				audience: schema.text(),
				category: schema.text().notNull(),
				created_at: timestamp().notNull().defaultNow(),
				dismissed_at: timestamp(),
				key: schema.text().notNull(),
				notification_id: schema.id(NOTIFICATION_ID_PREFIXES.notification),
				organization_id: schema.text(),
				payload: schema.jsonb().notNull(),
				read_at: timestamp(),
				topic: schema.text().notNull(),
				user_id: schema.text().notNull(),
				workspace_id: schema.text(),
			},
			(table) => [
				schema.uniqueIndex('notification_key_key').on(table.key),
				schema
					.index('notification_user_id_created_at_index')
					.on(
						table.user_id,
						table.created_at.desc(),
						table.notification_id.desc(),
					),
			],
		),
		notification_delivery: schema.table(
			{
				attempts: schema.integer().notNull().default(1),
				channel: schema
					.text({
						enum: DELIVERY_CHANNEL_VALUES,
					})
					.notNull(),
				created_at: timestamp().notNull().defaultNow(),
				error_code: schema.text(),
				key: schema.text().notNull(),
				lease_expires_at: timestamp(),
				notification_delivery_id: schema.id(
					NOTIFICATION_ID_PREFIXES.notification_delivery,
				),
				provider_message_id: schema.text(),
				recipient: schema.text().notNull(),
				sent_at: timestamp(),
				status: schema
					.text({
						enum: DELIVERY_STATUSES,
					})
					.notNull(),
				topic: schema.text().notNull(),
				updated_at: timestamp().notNull().defaultNow(),
				user_id: schema.text(),
				workspace_id: schema.text(),
			},
			(table) => [
				schema.uniqueIndex('notification_delivery_key_key').on(table.key),
				schema
					.index('notification_delivery_status_index')
					.on(table.status, table.updated_at),
			],
		),
		notification_preference: schema.table(
			{
				audience: schema.text(),
				category: schema.text().notNull(),
				channel: schema
					.text({
						enum: NOTIFICATION_CHANNELS,
					})
					.notNull(),
				created_at: timestamp().notNull().defaultNow(),
				enabled: schema.boolean().notNull(),
				notification_preference_id: schema.id(
					NOTIFICATION_ID_PREFIXES.notification_preference,
				),
				organization_id: schema.text(),
				updated_at: timestamp().notNull().defaultNow(),
				user_id: schema.text().notNull(),
			},
			(table) => [
				// NULLS NOT DISTINCT (PostgreSQL 15+): the person's own choice
				// (organization_id null) and one for the topics of every app
				// (audience null) are one row too, so the upsert finds it.
				schema
					.unique('notification_preference_scope_key')
					.on(
						table.user_id,
						table.organization_id,
						table.audience,
						table.category,
						table.channel,
					)
					.nullsNotDistinct(),
			],
		),
		notification_push_device: schema.table(
			{
				audience: schema.text().notNull(),
				created_at: timestamp().notNull().defaultNow(),
				invalidated_at: timestamp(),
				invalidation_reason: schema.text(),
				notification_push_device_id: schema.id(
					NOTIFICATION_ID_PREFIXES.notification_push_device,
				),
				platform: schema
					.text({
						enum: PUSH_PLATFORMS,
					})
					.notNull(),
				revoked_at: timestamp(),
				session_id: schema.text(),
				token: schema.text().notNull(),
				updated_at: timestamp().notNull().defaultNow(),
				user_id: schema.text().notNull(),
			},
			(table) => [
				schema
					.uniqueIndex('notification_push_device_platform_token_key')
					.on(table.platform, table.token),
				schema
					.index('notification_push_device_user_id_index')
					.on(table.user_id),
			],
		),
	}
}
