import { expect, it } from 'vitest'

import type {
	NotificationInboxFilter,
	NotificationInboxStore,
} from '@/inbox/inbox.store.js'

const day = (date: number) =>
	new Date(`2026-01-${String(date).padStart(2, '0')}T12:00:00.000Z`)

const INVOICE_ID = 'inv_00VdDB0dsU6VR8YL7XH7stf4'

/** Ana in two organizations, and Bia in Ana's, all with the same texts. */
async function seed(store: NotificationInboxStore) {
	const rows = [
		{
			category: 'custody',
			key: 'bike',
			payload: {
				gear_name: 'Bike 12m',
				invoice_id: INVOICE_ID,
				people: [
					{
						name: 'João Prado',
					},
				],
			},
		},
		{
			category: 'billing',
			key: 'discount',
			payload: {
				amount: 12900,
				name: '100% off_season \\ bike',
			},
		},
		{
			category: 'chat',
			key: 'foreign-organization',
			organization_id: 'org_2',
			payload: {
				name: 'Bike 12m João 100%',
			},
		},
		{
			category: 'custody',
			key: 'foreign-person',
			payload: {
				name: 'Bike 12m João 100%',
			},
			user_id: 'usr_bia',
		},
		{
			audience: 'console',
			category: 'custody',
			key: 'foreign-audience',
			payload: {
				name: 'Bike 12m João 100%',
			},
		},
		{
			category: 'custody',
			key: 'foreign-topic',
			payload: {
				name: 'Bike 12m João 100%',
			},
			topic: 'custody.retired',
		},
	]

	for (const [index, row] of rows.entries()) {
		await store.record({
			actor_user_id: null,
			audience: 'member',
			organization_id: 'org_1',
			recorded_at: day(index + 1),
			topic: 'custody.stay_received',
			user_id: 'usr_ana',
			workspace_id: null,
			...row,
		})
	}
}

const scope = {
	audience: 'member',
	organization_id: 'org_1',
	topics: [
		'custody.stay_received',
	],
	user_id: 'usr_ana',
}

/**
 * What the filters keep, for a store over whatever holds its rows. Each
 * read is asked of the list and of the counts: the two never disagree.
 */
export function inboxFilterCases(storeOf: () => NotificationInboxStore) {
	const keysOf = async (filter: NotificationInboxFilter) => {
		const store = storeOf()
		const page = await store.list({
			...scope,
			...filter,
			limit: 10,
			page: 1,
		})
		const counts = await store.counts({
			...scope,
			...filter,
		})

		expect(page.total).toBe(page.items.length)
		expect(counts.total).toBe(page.total)

		return page.items.map((item) => item.key)
	}

	it('keeps the categories asked for, or all but those', async () => {
		await seed(storeOf())

		for (const [category, keys] of [
			[
				{
					operator: 'in',
					values: [
						'custody',
						'chat',
					],
				},
				[
					'bike',
				],
			],
			[
				{
					operator: 'not_in',
					values: [
						'custody',
					],
				},
				[
					'discount',
				],
			],
			[
				{
					operator: 'present',
				},
				[
					'discount',
					'bike',
				],
			],
			[
				{
					operator: 'empty',
				},
				[],
			],
		] as const) {
			expect(
				await keysOf({
					category,
				}),
			).toEqual(keys)
		}
	})

	it('keeps the rows sent within the instants, each bound as written', async () => {
		await seed(storeOf())

		for (const [created_at, keys] of [
			[
				{
					greaterThan: day(1),
					operator: 'range',
				},
				[
					'discount',
				],
			],
			[
				{
					greaterThanOrEqual: day(1),
					lessThan: day(2),
					operator: 'range',
				},
				[
					'bike',
				],
			],
			[
				{
					lessThanOrEqual: day(2),
					operator: 'range',
				},
				[
					'discount',
					'bike',
				],
			],
			[
				{
					operator: 'present',
				},
				[
					'discount',
					'bike',
				],
			],
			[
				{
					operator: 'empty',
				},
				[],
			],
		] as const) {
			expect(
				await keysOf({
					created_at,
				}),
			).toEqual(keys)
		}
	})

	it('keeps only the dismissed rows with archived_only, over include_dismissed, and brings one back', async () => {
		const store = storeOf()

		await seed(store)

		const [discount, bike] = (
			await store.list({
				...scope,
				limit: 10,
				page: 1,
			})
		).items
		const target = {
			...scope,
			at: day(9),
			notification_id: String(bike?.notification_id),
		}

		await store.markRead({
			...target,
			notification_id: String(discount?.notification_id),
		})
		await store.dismiss(target)

		expect(
			await keysOf({
				archived_only: true,
			}),
		).toEqual([
			'bike',
		])
		expect(await keysOf({})).toEqual([
			'discount',
		])
		expect(
			(
				await store.list({
					...scope,
					archived_only: true,
					include_dismissed: true,
					limit: 10,
					page: 1,
					unread_only: true,
				})
			).items.map((item) => item.key),
		).toEqual([
			'bike',
		])
		expect(
			await store.counts({
				...scope,
				archived_only: true,
			}),
		).toEqual({
			total: 1,
			unread: 1,
		})

		for (const foreign of [
			{
				user_id: 'usr_bia',
			},
			{
				organization_id: 'org_2',
			},
			{
				audience: 'console',
			},
			{
				topics: [],
			},
		]) {
			expect(
				await store.unarchive({
					...target,
					...foreign,
				}),
			).toBeUndefined()
		}

		expect(
			await keysOf({
				archived_only: true,
			}),
		).toEqual([
			'bike',
		])
		expect((await store.unarchive(target))?.dismissed_at).toBeNull()
		expect((await store.unarchive(target))?.dismissed_at).toBeNull()
		expect(
			await keysOf({
				archived_only: true,
			}),
		).toEqual([])
		expect(await keysOf({})).toEqual([
			'discount',
			'bike',
		])
	})
}

/** The search, for a store whose rows can be searched. */
export function inboxSearchCases(storeOf: () => NotificationInboxStore) {
	it('finds a text among the payload’s values, never a key, a number, an id or a row outside the scope', async () => {
		const store = storeOf()

		await seed(store)

		for (const [mode, term, keys] of [
			[
				'contains',
				'BIKE',
				[
					'discount',
					'bike',
				],
			],
			[
				'contains',
				'joão',
				[
					'bike',
				],
			],
			[
				'contains',
				'joao',
				[
					'bike',
				],
			],
			[
				'starts_with',
				'bike',
				[
					'bike',
				],
			],
			[
				'exact',
				'bike 12M',
				[
					'bike',
				],
			],
			[
				'exact',
				'bike',
				[],
			],
			// The wildcards of LIKE are text.
			[
				'contains',
				'%',
				[
					'discount',
				],
			],
			[
				'contains',
				'_',
				[
					'discount',
				],
			],
			[
				'contains',
				'\\',
				[
					'discount',
				],
			],
			[
				'contains',
				'k%e',
				[],
			],
			// A key, a number, an id, and two values side by side.
			[
				'contains',
				'gear_name',
				[],
			],
			[
				'contains',
				'12900',
				[],
			],
			[
				'contains',
				'inv_',
				[],
			],
			[
				'exact',
				INVOICE_ID,
				[],
			],
			[
				'contains',
				'12m João',
				[],
			],
			[
				'contains',
				"' or true --",
				[],
			],
		] as const) {
			const filter = {
				search: {
					mode,
					term,
				},
			}
			const page = await store.list({
				...scope,
				...filter,
				limit: 10,
				page: 1,
			})

			expect(
				page.items.map((item) => item.key),
				`${mode} ${term}`,
			).toEqual(keys)
			expect(
				(
					await store.counts({
						...scope,
						...filter,
					})
				).total,
				`${mode} ${term}`,
			).toBe(keys.length)
		}
	})

	it('adds the search to the other filters', async () => {
		const store = storeOf()

		await seed(store)

		expect(
			(
				await store.list({
					...scope,
					category: {
						operator: 'in',
						values: [
							'billing',
						],
					},
					created_at: {
						greaterThan: day(1),
						operator: 'range',
					},
					limit: 10,
					page: 1,
					search: {
						mode: 'contains',
						term: 'bike',
					},
					unread_only: true,
				})
			).items.map((item) => item.key),
		).toEqual([
			'discount',
		])
		expect(
			await store.counts({
				...scope,
				archived_only: true,
				search: {
					mode: 'contains',
					term: 'bike',
				},
			}),
		).toEqual({
			total: 0,
			unread: 0,
		})
	})
}
