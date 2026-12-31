import { beforeEach, describe, expect, it } from 'vitest'

import { inboxCountsManyCases } from '@/inbox/inbox.counts-many.fixture.js'
import {
	inboxFilterCases,
	inboxSearchCases,
} from '@/inbox/inbox.filter.fixture.js'
import type { NotificationInboxRecordInput } from '@/inbox/inbox.store.js'
import { MemoryNotificationInboxStore } from '@/inbox/memory.inbox.store.js'

const AT = new Date('2026-01-01T00:00:00.000Z')
const LATER = new Date('2026-01-02T00:00:00.000Z')

function input(
	overrides: Partial<NotificationInboxRecordInput> = {},
): NotificationInboxRecordInput {
	return {
		actor_user_id: null,
		audience: 'member',
		category: 'custody',
		key: 'custody.stay_received:usr_1:cst_1',
		organization_id: null,
		payload: {
			gear_name: 'Bike',
		},
		recorded_at: AT,
		topic: 'custody.stay_received',
		user_id: 'usr_1',
		workspace_id: 'wsp_1',
		...overrides,
	}
}

async function seeded() {
	const store = new MemoryNotificationInboxStore()

	await store.record(input())
	await store.record(
		input({
			audience: 'console',
			key: 'k2',
		}),
	)
	await store.record(
		input({
			audience: null,
			key: 'k3',
		}),
	)
	await store.record(
		input({
			key: 'k4',
			user_id: 'usr_2',
		}),
	)

	return store
}

describe('MemoryNotificationInboxStore.record', () => {
	it('records one row per key: a repeat returns the row already there', async () => {
		const store = new MemoryNotificationInboxStore()

		const first = await store.record(input())
		const again = await store.record(
			input({
				payload: {
					gear_name: 'changed',
				},
			}),
		)

		expect(first).toEqual({
			created: true,
			notification: {
				actor_user_id: null,
				audience: 'member',
				category: 'custody',
				created_at: AT,
				dismissed_at: null,
				key: 'custody.stay_received:usr_1:cst_1',
				notification_id: 'notification-1',
				organization_id: null,
				payload: {
					gear_name: 'Bike',
				},
				read_at: null,
				topic: 'custody.stay_received',
				user_id: 'usr_1',
				workspace_id: 'wsp_1',
			},
		})
		expect(again.created).toBe(false)
		expect(again.notification.payload).toEqual({
			gear_name: 'Bike',
		})
		expect(store.records).toHaveLength(1)
	})
})

describe('MemoryNotificationInboxStore — reading one person’s inbox', () => {
	it('pages newest first, the person’s rows of the audience and of every app', async () => {
		const store = await seeded()

		const page = await store.list({
			audience: 'member',
			limit: 1,
			page: 1,
			user_id: 'usr_1',
		})

		expect(page.total).toBe(2)
		expect(page.items.map(({ key }) => key)).toEqual([
			'k3',
		])
		expect(
			(
				await store.list({
					audience: 'member',
					limit: 1,
					page: 2,
					user_id: 'usr_1',
				})
			).items.map(({ key }) => key),
		).toEqual([
			'custody.stay_received:usr_1:cst_1',
		])
		expect(
			(
				await store.list({
					limit: 10,
					page: 0,
					user_id: 'usr_1',
				})
			).total,
		).toBe(3)
	})

	it('counts, marks read and unread, dismisses, and leaves dismissed rows out unless asked', async () => {
		const store = await seeded()
		const scope = {
			audience: 'member',
			user_id: 'usr_1',
		}

		expect(await store.counts(scope)).toEqual({
			total: 2,
			unread: 2,
		})

		const read = await store.markRead({
			at: AT,
			notification_id: 'notification-1',
			user_id: 'usr_1',
		})
		const readAgain = await store.markRead({
			at: LATER,
			notification_id: 'notification-1',
			user_id: 'usr_1',
		})

		expect(read?.read_at).toEqual(AT)
		expect(readAgain?.read_at).toEqual(AT)
		expect(
			(
				await store.list({
					...scope,
					limit: 10,
					page: 1,
					unread_only: true,
				})
			).items.map(({ notification_id }) => notification_id),
		).toEqual([
			'notification-3',
		])

		const unread = await store.markUnread({
			at: LATER,
			notification_id: 'notification-1',
			user_id: 'usr_1',
		})

		expect(unread?.read_at).toBeNull()

		const dismissed = await store.dismiss({
			at: LATER,
			notification_id: 'notification-3',
			user_id: 'usr_1',
		})

		expect(dismissed?.dismissed_at).toEqual(LATER)
		expect(await store.counts(scope)).toEqual({
			total: 1,
			unread: 1,
		})
		expect(
			(
				await store.list({
					...scope,
					include_dismissed: true,
					limit: 10,
					page: 1,
				})
			).total,
		).toBe(2)
	})

	it('answers undefined for a row of someone else, or none', async () => {
		const store = await seeded()

		for (const change of [
			store.markRead.bind(store),
			store.markUnread.bind(store),
			store.dismiss.bind(store),
		]) {
			expect(
				await change({
					at: AT,
					notification_id: 'notification-4',
					user_id: 'usr_1',
				}),
			).toBeUndefined()
		}
	})

	it('marks every unread row of the scope read and returns the badge', async () => {
		const store = await seeded()

		expect(
			await store.markAllRead({
				at: AT,
				audience: 'console',
				user_id: 'usr_1',
			}),
		).toEqual({
			total: 2,
			unread: 0,
		})
		// The member row was outside the scope: still unread.
		expect(
			await store.counts({
				audience: 'member',
				user_id: 'usr_1',
			}),
		).toEqual({
			total: 2,
			unread: 1,
		})
		expect(
			await store.counts({
				user_id: 'usr_2',
			}),
		).toEqual({
			total: 1,
			unread: 1,
		})
	})

	it('forgets every row on clear', async () => {
		const store = await seeded()

		store.clear()

		expect(store.records).toEqual([])
		expect((await store.record(input())).created).toBe(true)
	})
})

describe('MemoryNotificationInboxStore — the organization', () => {
	it('keeps the organization’s rows and those of none, and finds no row of another organization', async () => {
		const store = new MemoryNotificationInboxStore()

		for (const [key, organizationId] of [
			[
				'k1',
				'org_1',
			],
			[
				'k2',
				'org_2',
			],
			[
				'k3',
				null,
			],
		] as const) {
			await store.record(
				input({
					key,
					organization_id: organizationId,
				}),
			)
		}

		const scoped = {
			organization_id: 'org_1',
			user_id: 'usr_1',
		}

		expect(
			(
				await store.list({
					...scoped,
					limit: 10,
					page: 1,
				})
			).items.map((record) => record.key),
		).toEqual([
			'k3',
			'k1',
		])
		expect(
			(
				await store.list({
					limit: 10,
					organization_id: null,
					page: 1,
					user_id: 'usr_1',
				})
			).items.map((record) => record.key),
		).toEqual([
			'k3',
		])
		expect(
			await store.markRead({
				...scoped,
				at: LATER,
				notification_id: 'notification-2',
			}),
		).toBeUndefined()
		expect(
			await store.markAllRead({
				...scoped,
				at: LATER,
			}),
		).toEqual({
			total: 2,
			unread: 0,
		})
		expect(
			store.records.find((record) => record.key === 'k2')?.read_at,
		).toBeNull()
	})
})

describe('MemoryNotificationInboxStore — the badges of several organizations', () => {
	let store: MemoryNotificationInboxStore

	beforeEach(() => {
		store = new MemoryNotificationInboxStore()
	})

	inboxCountsManyCases(() => store)
})

describe('MemoryNotificationInboxStore — the filters', () => {
	let store: MemoryNotificationInboxStore

	beforeEach(() => {
		store = new MemoryNotificationInboxStore()
	})

	inboxFilterCases(() => store)
	inboxSearchCases(() => store)
})
