import 'reflect-metadata'

import {
	createSchemaBuilder,
	materializeSchema,
} from '@turystack/nestjs-database/postgresql'
import { getTableColumns } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { inboxFilterCases } from '@/inbox/inbox.filter.fixture.js'
import {
	NOTIFICATION_TABLE,
	notificationTables,
} from '@/postgresql/notification.tables.js'
import { memoryRepository } from '@/postgresql/postgresql.fixture.js'
import { PostgresqlNotificationInboxStore } from '@/postgresql/postgresql.inbox.store.js'
import type { NotificationRepository } from '@/postgresql/postgresql.repository.js'

/**
 * The store's logic over a repository that interprets its `where`
 * callbacks; what the statements do on a real server is proven in
 * `postgresql.stores.e2e.test.ts`.
 */
function setup() {
	const table = memoryRepository({
		key: 'notification_id',
	})

	return {
		rows: table.rows,
		store: new PostgresqlNotificationInboxStore(table.repository),
	}
}

const at = (minute: number) =>
	new Date(`2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`)

function input(key: string, overrides: Record<string, unknown> = {}) {
	return {
		actor_user_id: null,
		audience: null,
		category: 'custody',
		key,
		organization_id: null,
		payload: {
			gear_name: 'Bike 12m',
		},
		recorded_at: at(1),
		topic: 'custody.stay_received',
		user_id: 'usr_ana',
		workspace_id: null,
		...overrides,
	}
}

describe('PostgresqlNotificationInboxStore', () => {
	it('asks DatabaseModule for the repository of notification', () => {
		const parameters = Reflect.getMetadata(
			'self:paramtypes',
			PostgresqlNotificationInboxStore,
		) as {
			index: number
			param: string
		}[]

		expect(parameters[0]?.param).toContain(NOTIFICATION_TABLE)
	})

	it('records a fact once: a repeat answers the row already there', async () => {
		const { rows, store } = setup()

		const first = await store.record(input('k1'))
		const again = await store.record(
			input('k1', {
				payload: {
					gear_name: 'changed',
				},
			}),
		)

		expect(first.created).toBe(true)
		expect(first.notification).toMatchObject({
			audience: null,
			category: 'custody',
			created_at: at(1),
			dismissed_at: null,
			key: 'k1',
			payload: {
				gear_name: 'Bike 12m',
			},
			read_at: null,
			user_id: 'usr_ana',
		})
		expect(first.notification.notification_id).toMatch(/^ntf_/)
		expect(again).toEqual({
			created: false,
			notification: first.notification,
		})
		expect(rows).toHaveLength(1)
	})

	it('lists the person’s rows newest first, paged, filtered and scoped by audience', async () => {
		const { store } = setup()

		await store.record(input('k1'))
		await store.record(
			input('k2', {
				actor_user_id: null,
				audience: 'member',
				organization_id: null,
				recorded_at: at(2),
			}),
		)
		await store.record(
			input('k3', {
				actor_user_id: null,
				audience: 'management',
				organization_id: null,
				recorded_at: at(3),
			}),
		)
		await store.record(
			input('k4', {
				actor_user_id: null,
				organization_id: null,
				recorded_at: at(4),
				user_id: 'usr_bia',
			}),
		)

		const everything = await store.list({
			limit: 2,
			page: 1,
			user_id: 'usr_ana',
		})

		expect(everything.total).toBe(3)
		expect(everything.items.map((item) => item.key)).toEqual([
			'k3',
			'k2',
		])
		expect(
			(
				await store.list({
					limit: 2,
					page: 2,
					user_id: 'usr_ana',
				})
			).items.map((item) => item.key),
		).toEqual([
			'k1',
		])
		expect(
			(
				await store.list({
					audience: 'member',
					limit: 10,
					page: 1,
					user_id: 'usr_ana',
				})
			).items.map((item) => item.key),
		).toEqual([
			'k2',
			'k1',
		])
		expect(
			(
				await store.list({
					audience: null,
					limit: 10,
					page: 1,
					user_id: 'usr_ana',
				})
			).items.map((item) => item.key),
		).toEqual([
			'k1',
		])
	})

	it('reads, unreads and dismisses only the person’s row, keeping the first instant', async () => {
		const { store } = setup()
		const { notification } = await store.record(input('k1'))
		const target = {
			notification_id: notification.notification_id,
			user_id: 'usr_ana',
		}

		expect(
			(
				await store.markRead({
					...target,
					at: at(5),
				})
			)?.read_at,
		).toEqual(at(5))
		expect(
			(
				await store.markRead({
					...target,
					at: at(9),
				})
			)?.read_at,
		).toEqual(at(5))
		expect(
			(
				await store.markUnread({
					...target,
					at: at(6),
				})
			)?.read_at,
		).toBeNull()
		expect(
			(
				await store.dismiss({
					...target,
					at: at(7),
				})
			)?.dismissed_at,
		).toEqual(at(7))
		expect(
			await store.markRead({
				...target,
				at: at(8),
				user_id: 'usr_bia',
			}),
		).toBeUndefined()
		expect(
			await store.dismiss({
				at: at(8),
				notification_id: 'ntf_unknown',
				user_id: 'usr_ana',
			}),
		).toBeUndefined()
	})

	it('counts the rows not dismissed and the unread, hides dismissed rows unless asked, and reads all', async () => {
		const { store } = setup()
		const first = await store.record(input('k1'))

		await store.record(
			input('k2', {
				actor_user_id: null,
				organization_id: null,
				recorded_at: at(2),
			}),
		)
		await store.record(
			input('k3', {
				actor_user_id: null,
				organization_id: null,
				recorded_at: at(3),
			}),
		)
		await store.dismiss({
			at: at(4),
			notification_id: first.notification.notification_id,
			user_id: 'usr_ana',
		})

		expect(
			await store.counts({
				user_id: 'usr_ana',
			}),
		).toEqual({
			total: 2,
			unread: 2,
		})
		expect(
			(
				await store.list({
					include_dismissed: true,
					limit: 10,
					page: 1,
					user_id: 'usr_ana',
				})
			).total,
		).toBe(3)
		expect(
			await store.markAllRead({
				at: at(5),
				user_id: 'usr_ana',
			}),
		).toEqual({
			total: 2,
			unread: 0,
		})
		expect(
			(
				await store.list({
					limit: 10,
					page: 1,
					unread_only: true,
					user_id: 'usr_ana',
				})
			).total,
		).toBe(0)
	})

	it('reads a payload a driver handed back as text', async () => {
		const { rows, store } = setup()
		const { notification } = await store.record(input('k1'))

		;(rows[0] as Record<string, unknown>).payload = '{"a":1}'
		;(rows[0] as Record<string, unknown>).created_at =
			'2026-01-01T00:01:00.000Z'

		const [item] = (
			await store.list({
				limit: 1,
				page: 0,
				user_id: 'usr_ana',
			})
		).items

		expect(item).toMatchObject({
			created_at: at(1),
			notification_id: notification.notification_id,
			payload: {
				a: 1,
			},
		})
	})

	it('scopes by organization: its rows and those of none; another organization’s row is not found nor marked', async () => {
		const { store } = setup()

		await store.record(
			input('k1', {
				organization_id: 'org_1',
				recorded_at: at(1),
			}),
		)

		const other = await store.record(
			input('k2', {
				organization_id: 'org_2',
				recorded_at: at(2),
			}),
		)

		await store.record(
			input('k3', {
				recorded_at: at(3),
			}),
		)

		const scope = {
			organization_id: 'org_1',
			user_id: 'usr_ana',
		}

		expect(
			(
				await store.list({
					...scope,
					limit: 10,
					page: 1,
				})
			).items.map((item) => item.key),
		).toEqual([
			'k3',
			'k1',
		])
		expect(
			await store.dismiss({
				...scope,
				at: at(9),
				notification_id: other.notification.notification_id,
			}),
		).toBeUndefined()
		expect(
			await store.markAllRead({
				...scope,
				at: at(9),
			}),
		).toEqual({
			total: 2,
			unread: 0,
		})
		expect(
			await store.counts({
				organization_id: 'org_2',
				user_id: 'usr_ana',
			}),
		).toEqual({
			total: 2,
			unread: 1,
		})
	})

	it('keeps the organization and the actor it records', async () => {
		const { store } = setup()

		const { notification } = await store.record(
			input('k1', {
				actor_user_id: 'usr_bia',
				organization_id: 'org_1',
			}),
		)

		expect(notification).toMatchObject({
			actor_user_id: 'usr_bia',
			organization_id: 'org_1',
		})
	})
})

describe('PostgresqlNotificationInboxStore.countsMany', () => {
	const { notification } = materializeSchema(
		notificationTables(createSchemaBuilder()),
	)

	/** The store over a driver that answers `rows` and keeps each statement. */
	function over(rows: unknown[][]) {
		const send = vi.fn(async (_statement: unknown, _values: unknown[]) => ({
			rows,
		}))
		const database = drizzle({
			query: send,
		} as never)

		return {
			send,
			store: new PostgresqlNotificationInboxStore({
				query: (fields: (columns: unknown) => never) =>
					database
						.select(fields(getTableColumns(notification)))
						.from(notification),
				table: notification,
			} as unknown as NotificationRepository),
		}
	}

	it('reads every organization in one statement, zero where there is no row', async () => {
		const { send, store } = over([
			[
				'org_1',
				'3',
				'1',
			],
			[
				null,
				'2',
				'2',
			],
		])

		expect(
			await store.countsMany({
				organization_ids: [
					'org_2',
					'org_1',
				],
				user_id: 'usr_ana',
			}),
		).toEqual([
			{
				organization_id: 'org_2',
				total: 2,
				unread: 2,
			},
			{
				organization_id: 'org_1',
				total: 5,
				unread: 3,
			},
		])
		expect(send).toHaveBeenCalledTimes(1)
		expect(send.mock.calls[0]?.[0]).toMatchObject({
			text: expect.stringMatching(
				/group by "notification"\."organization_id"$/,
			),
		})
	})

	it('sends nothing for no organization', async () => {
		const { send, store } = over([])

		expect(
			await store.countsMany({
				organization_ids: [],
				user_id: 'usr_ana',
			}),
		).toEqual([])
		expect(send).not.toHaveBeenCalled()
	})
})

describe('PostgresqlNotificationInboxStore — the filters', () => {
	let store: PostgresqlNotificationInboxStore

	beforeEach(() => {
		store = setup().store
	})

	inboxFilterCases(() => store)
})
