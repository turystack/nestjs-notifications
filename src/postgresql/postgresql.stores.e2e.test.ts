import 'reflect-metadata'

import { Test, type TestingModule } from '@nestjs/testing'
import {
	DatabaseModule,
	DatabaseService,
	defineDatabaseSchema,
} from '@turystack/nestjs-database'
import { schemaStatements } from '@turystack/nestjs-database/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
	NOTIFICATION_DELIVERY_STORE,
	NOTIFICATION_INBOX_STORE,
	NOTIFICATION_PREFERENCE_STORE,
	NOTIFICATION_PUSH_DEVICE_STORE,
} from '@/notifications.constants.js'

import type { NotificationDeliveryStore } from '@/delivery/delivery.store.js'
import { inboxCountsManyCases } from '@/inbox/inbox.counts-many.fixture.js'
import {
	inboxFilterCases,
	inboxSearchCases,
} from '@/inbox/inbox.filter.fixture.js'
import type { NotificationInboxStore } from '@/inbox/inbox.store.js'
import { notificationTables } from '@/postgresql/notification.tables.js'
import { E2E_DATABASE_URL } from '@/postgresql/postgresql.e2e.fixture.js'
import { NotificationsPostgresqlModule } from '@/postgresql/postgresql.providers.js'
import { preferenceScopeCases } from '@/preference/preference.scopes.fixture.js'
import type { NotificationPreferenceStore } from '@/preference/preference.store.js'
import type { NotificationPushDeviceStore } from '@/push/push.types.js'

/**
 * No mocks: a real Postgres at `TEST_DATABASE_URL`, and two applications —
 * two pools — standing for two workers. What one process cannot show: a
 * fact recorded once, and one winner when both claim a delivery at once.
 */
const DATABASE_URL = E2E_DATABASE_URL

const databaseSchema = defineDatabaseSchema((schema) => ({
	...notificationTables(schema),
}))

const TABLES = [
	'notification',
	'notification_delivery',
	'notification_preference',
	'notification_push_device',
]

type RawClient = {
	execute(query: string): Promise<{
		rows: Record<string, unknown>[]
	}>
}

async function startWorker(): Promise<TestingModule> {
	const moduleRef = await Test.createTestingModule({
		imports: [
			DatabaseModule.register({
				adapter: 'postgresql',
				postgresql: {
					url: DATABASE_URL,
				},
				schemaResolver: databaseSchema,
			}),
			NotificationsPostgresqlModule.register(),
		],
	}).compile()

	await moduleRef.init()

	return moduleRef
}

let first: TestingModule
let second: TestingModule
let database: RawClient

beforeAll(async () => {
	first = await startWorker()
	second = await startWorker()
	database = first.get(DatabaseService).raw as unknown as RawClient

	await database.execute(`drop table if exists ${TABLES.join(', ')}`)

	for (const statement of schemaStatements(databaseSchema)) {
		await database.execute(statement)
	}
})

afterAll(async () => {
	await database?.execute(`drop table if exists ${TABLES.join(', ')}`)
	await first?.close()
	await second?.close()
})

beforeEach(async () => {
	for (const table of TABLES) {
		await database.execute(`delete from ${table}`)
	}
})

const now = new Date('2026-01-01T00:00:00.000Z')

describe('the PostgreSQL stores on a real server', () => {
	it('records a fact once, even when two workers record it at once', async () => {
		const input = {
			actor_user_id: null,
			audience: null,
			category: 'custody',
			key: 'custody.stay_received:usr_ana:cst_1',
			organization_id: null,
			payload: {
				gear_name: 'Bike 12m',
			},
			recorded_at: now,
			topic: 'custody.stay_received',
			user_id: 'usr_ana',
			workspace_id: null,
		}
		const results = await Promise.all([
			first.get<NotificationInboxStore>(NOTIFICATION_INBOX_STORE).record(input),
			second
				.get<NotificationInboxStore>(NOTIFICATION_INBOX_STORE)
				.record(input),
		])

		expect(results.filter((result) => result.created)).toHaveLength(1)
		expect(results[0].notification.notification_id).toBe(
			results[1].notification.notification_id,
		)
		expect(
			await first.get<NotificationInboxStore>(NOTIFICATION_INBOX_STORE).counts({
				user_id: 'usr_ana',
			}),
		).toEqual({
			total: 1,
			unread: 1,
		})
	})

	it('leaves the rows of a topic outside the scope’s list out of the list, the counts and every change', async () => {
		const inbox = first.get<NotificationInboxStore>(NOTIFICATION_INBOX_STORE)
		const rows = []

		for (const topic of [
			'custody.stay_received',
			'custody.retired',
		]) {
			rows.push(
				await inbox.record({
					actor_user_id: null,
					audience: null,
					category: 'custody',
					key: `${topic}:usr_ana:cst_1`,
					organization_id: null,
					payload: {},
					recorded_at: now,
					topic,
					user_id: 'usr_ana',
					workspace_id: null,
				}),
			)
		}

		const scope = {
			topics: [
				'custody.stay_received',
			],
			user_id: 'usr_ana',
		}
		const retired = rows[1]?.notification.notification_id as string

		expect(
			await inbox.list({
				...scope,
				limit: 10,
				page: 1,
			}),
		).toMatchObject({
			items: [
				{
					topic: 'custody.stay_received',
				},
			],
			total: 1,
		})
		expect(await inbox.counts(scope)).toEqual({
			total: 1,
			unread: 1,
		})
		expect(
			await inbox.markRead({
				...scope,
				at: now,
				notification_id: retired,
			}),
		).toBeUndefined()

		await inbox.markAllRead({
			...scope,
			at: now,
		})

		expect(
			await inbox.counts({
				user_id: 'usr_ana',
			}),
		).toEqual({
			total: 2,
			unread: 1,
		})
		expect(
			await inbox.counts({
				topics: [],
				user_id: 'usr_ana',
			}),
		).toEqual({
			total: 0,
			unread: 0,
		})
	})

	it('gives a delivery to one of two workers claiming it at once', async () => {
		const claim = {
			channel: 'push' as const,
			key: 'push:chat.message_received:npd_1:msg_1',
			lease_milliseconds: 60_000,
			now,
			recipient: 'npd_1',
			topic: 'chat.message_received',
			user_id: 'usr_ana',
			workspace_id: null,
		}
		const claims = await Promise.all([
			first
				.get<NotificationDeliveryStore>(NOTIFICATION_DELIVERY_STORE)
				.claim(claim),
			second
				.get<NotificationDeliveryStore>(NOTIFICATION_DELIVERY_STORE)
				.claim(claim),
		])

		expect(claims.map((result) => result.outcome).sort()).toEqual([
			'busy',
			'claimed',
		])
	})

	it('saves preferences and moves a device token between people', async () => {
		const preferences = first.get<NotificationPreferenceStore>(
			NOTIFICATION_PREFERENCE_STORE,
		)
		const devices = first.get<NotificationPushDeviceStore>(
			NOTIFICATION_PUSH_DEVICE_STORE,
		)

		await preferences.save({
			choices: [
				{
					audience: null,
					category: 'chat',
					channel: 'push',
					enabled: false,
				},
			],
			user_id: 'usr_ana',
		})
		await preferences.save({
			choices: [
				{
					audience: null,
					category: 'chat',
					channel: 'push',
					enabled: true,
				},
			],
			user_id: 'usr_ana',
		})

		expect(
			await preferences.findByUser({
				user_id: 'usr_ana',
			}),
		).toEqual([
			{
				audience: null,
				category: 'chat',
				channel: 'push',
				enabled: true,
				organization_id: null,
				user_id: 'usr_ana',
			},
		])

		// The person's own choice and an organization's are two rows; saving
		// the own one again finds it (NULLS NOT DISTINCT), never a third.
		await preferences.save({
			choices: [
				{
					audience: null,
					category: 'chat',
					channel: 'push',
					enabled: false,
				},
			],
			organization_id: 'org_1',
			user_id: 'usr_ana',
		})
		await preferences.save({
			choices: [
				{
					audience: null,
					category: 'chat',
					channel: 'push',
					enabled: false,
				},
			],
			user_id: 'usr_ana',
		})

		expect(
			(
				await preferences.findByUsers({
					audience: null,
					category: 'chat',
					organization_id: 'org_1',
					user_ids: [
						'usr_ana',
					],
				})
			)
				.map((choice) => `${choice.organization_id}:${choice.enabled}`)
				.sort(),
		).toEqual([
			'null:false',
			'org_1:false',
		])

		const registered = await devices.register({
			at: now,
			audience: 'member',
			platform: 'apns',
			token: 'tok',
			user_id: 'usr_ana',
		})
		const moved = await devices.register({
			at: now,
			audience: 'member',
			platform: 'apns',
			session_id: 'ses_bia',
			token: 'tok',
			user_id: 'usr_bia',
		})

		expect(moved.push_device_id).toBe(registered.push_device_id)
		expect(
			await devices.findActiveByUser({
				user_id: 'usr_ana',
			}),
		).toEqual([])
		expect(moved.session_id).toBe('ses_bia')
		expect(
			await devices.revokeBySession({
				at: now,
				session_id: 'ses_bia',
				user_id: 'usr_bia',
			}),
		).toBe(1)
		expect(
			await devices.findActiveByUser({
				user_id: 'usr_bia',
			}),
		).toEqual([])
	})
})

describe('the scope of a switch, on a real server', () => {
	preferenceScopeCases(() => [
		first.get<NotificationPreferenceStore>(NOTIFICATION_PREFERENCE_STORE),
		second.get<NotificationPreferenceStore>(NOTIFICATION_PREFERENCE_STORE),
	])
})

describe('the badges of several organizations, on a real server', () => {
	const store = () =>
		first.get<NotificationInboxStore>(NOTIFICATION_INBOX_STORE)

	inboxCountsManyCases(store)

	it('searches the payload, and leaves the rows of a test out', async () => {
		for (const [key, gear] of [
			[
				'k1',
				'João’s bike',
			],
			[
				'k2',
				'Board',
			],
			[
				'k3',
				'João’s board',
			],
		] as const) {
			await store().record({
				actor_user_id: null,
				audience: null,
				category: 'custody',
				key,
				organization_id: 'org_1',
				payload: {
					gear_name: gear,
				},
				recorded_at: now,
				topic: 'custody.stay_received',
				user_id: 'usr_ana',
				workspace_id: null,
			})
		}

		await database.execute(
			"update notification set is_test = true where key = 'k3'",
		)

		expect(
			await store().countsMany({
				organization_ids: [
					'org_1',
				],
				search: {
					mode: 'contains',
					term: 'joao',
				},
				user_id: 'usr_ana',
			}),
		).toEqual([
			{
				organization_id: 'org_1',
				total: 1,
				unread: 1,
			},
		])
	})
})

describe('the filters of the inbox, on a real server', () => {
	const store = () =>
		first.get<NotificationInboxStore>(NOTIFICATION_INBOX_STORE)

	inboxFilterCases(store)
	inboxSearchCases(store)
})
