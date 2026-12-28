import {
	createSchemaBuilder,
	materializeSchema,
} from '@turystack/nestjs-database/postgresql'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { notificationTables } from '@/postgresql/notification.tables.js'
import {
	NotificationsPostgresqlModule,
	notificationPostgresqlProviders,
} from '@/postgresql/postgresql.providers.js'

describe('notificationTables', () => {
	it('declares the four tables with prefixed keys, their unique keys and is_test', () => {
		const tables = materializeSchema(notificationTables(createSchemaBuilder()))

		expect(Object.keys(tables).sort()).toEqual([
			'notification',
			'notification_delivery',
			'notification_preference',
			'notification_push_device',
		])

		const describe = (name: keyof typeof tables) => {
			const config = getTableConfig(tables[name])

			return {
				columns: config.columns.map((column) => column.name).sort(),
				unique: [
					...config.indexes
						.filter((index) => index.config.unique)
						.map((index) => index.config.name),
					...config.uniqueConstraints.map(
						(constraint) =>
							`${constraint.name}${constraint.nullsNotDistinct ? ' nulls not distinct' : ''}`,
					),
				],
			}
		}

		expect(describe('notification')).toEqual({
			columns: [
				'actor_user_id',
				'audience',
				'category',
				'created_at',
				'dismissed_at',
				'is_test',
				'key',
				'notification_id',
				'organization_id',
				'payload',
				'read_at',
				'topic',
				'user_id',
				'workspace_id',
			],
			unique: [
				'notification_key_key',
			],
		})
		expect(describe('notification_delivery').columns).toContain(
			'lease_expires_at',
		)
		expect(describe('notification_preference').columns).toEqual(
			expect.arrayContaining([
				'audience',
				'organization_id',
			]),
		)
		expect(describe('notification_delivery').unique).toEqual([
			'notification_delivery_key_key',
		])
		expect(describe('notification_preference').unique).toEqual([
			'notification_preference_scope_key nulls not distinct',
		])
		expect(describe('notification_push_device').unique).toEqual([
			'notification_push_device_platform_token_key',
		])
	})

	it('names every constraint and index within the 63 characters PostgreSQL keeps', () => {
		const tables = materializeSchema(notificationTables(createSchemaBuilder()))
		const names = Object.values(tables).flatMap((table) => {
			const config = getTableConfig(table)

			return [
				...config.indexes.map((index) => index.config.name),
				...config.uniqueConstraints.map((constraint) => constraint.name),
				...config.primaryKeys.map((key) => key.getName()),
				...config.checks.map((check) => check.name),
				...config.foreignKeys.map((key) => key.getName()),
				...config.columns
					.filter((column) => column.primary)
					.map(() => `${config.name}_pkey`),
			]
		})

		expect(names).toHaveLength(11)
		expect(names.filter((name) => (name ?? '').length > 63)).toEqual([])
		expect(names.filter((name) => !name)).toEqual([])
	})
})

describe('NotificationsPostgresqlModule', () => {
	it('binds each store to its token', () => {
		const module = NotificationsPostgresqlModule.register()

		expect(module.providers).toEqual(notificationPostgresqlProviders())
		expect(module.exports).toHaveLength(10)
	})
})
