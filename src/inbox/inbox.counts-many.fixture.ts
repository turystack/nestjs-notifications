import { expect, it } from 'vitest'

import type {
	NotificationInboxFilter,
	NotificationInboxStore,
} from '@/inbox/inbox.store.js'

const at = (minute: number) =>
	new Date(`2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`)

/** Ana's rows in two organizations and in none, and what is not hers to count. */
async function seed(store: NotificationInboxStore) {
	const rows = [
		{
			key: 'first',
			organization_id: 'org_1',
		},
		{
			category: 'billing',
			key: 'read',
			organization_id: 'org_1',
			state: 'read',
		},
		{
			key: 'dismissed',
			organization_id: 'org_1',
			state: 'dismissed',
		},
		{
			key: 'second',
			organization_id: 'org_2',
		},
		{
			key: 'own',
			organization_id: null,
		},
		{
			key: 'own-read',
			organization_id: null,
			state: 'read',
		},
		{
			key: 'not-asked',
			organization_id: 'org_9',
		},
		{
			key: 'foreign-person',
			organization_id: 'org_1',
			user_id: 'usr_bia',
		},
		{
			audience: 'console',
			key: 'foreign-audience',
			organization_id: 'org_1',
		},
		{
			key: 'foreign-topic',
			organization_id: 'org_1',
			topic: 'custody.retired',
		},
	]

	for (const [index, { state, ...row }] of rows.entries()) {
		const { notification } = await store.record({
			actor_user_id: null,
			audience: 'member',
			category: 'custody',
			payload: {},
			recorded_at: at(index),
			topic: 'custody.stay_received',
			user_id: 'usr_ana',
			workspace_id: null,
			...row,
		})
		const target = {
			at: at(30),
			notification_id: notification.notification_id,
			user_id: notification.user_id,
		}

		if (state === 'read') {
			await store.markRead(target)
		}

		if (state === 'dismissed') {
			await store.dismiss(target)
		}
	}
}

const scope = {
	audience: 'member',
	topics: [
		'custody.stay_received',
	],
	user_id: 'usr_ana',
}

/** `countsMany`, for a store over whatever holds its rows. */
export function inboxCountsManyCases(storeOf: () => NotificationInboxStore) {
	it('counts each organization with the rows of none, in the order asked for, an id once', async () => {
		await seed(storeOf())

		expect(
			await storeOf().countsMany({
				...scope,
				organization_ids: [
					'org_2',
					'org_1',
					'org_3',
					'org_2',
				],
			}),
		).toEqual([
			{
				organization_id: 'org_2',
				total: 3,
				unread: 2,
			},
			{
				organization_id: 'org_1',
				total: 4,
				unread: 2,
			},
			{
				organization_id: 'org_3',
				total: 2,
				unread: 1,
			},
		])
	})

	it('answers zero for the organizations of a person with no row, and nothing for no organization', async () => {
		await seed(storeOf())

		expect(
			await storeOf().countsMany({
				organization_ids: [
					'org_1',
				],
				user_id: 'usr_eve',
			}),
		).toEqual([
			{
				organization_id: 'org_1',
				total: 0,
				unread: 0,
			},
		])
		expect(
			await storeOf().countsMany({
				...scope,
				organization_ids: [],
			}),
		).toEqual([])
	})

	it('answers for each organization what counts answers, whatever the filters', async () => {
		await seed(storeOf())

		const filters: NotificationInboxFilter[] = [
			{},
			{
				archived_only: true,
			},
			{
				category: {
					operator: 'in',
					values: [
						'billing',
					],
				},
			},
			{
				created_at: {
					greaterThan: at(0),
					lessThanOrEqual: at(4),
					operator: 'range',
				},
			},
		]
		const organizationIds = [
			'org_1',
			'org_2',
			'org_3',
		]

		for (const filter of filters) {
			for (const person of [
				scope,
				{
					user_id: 'usr_ana',
				},
				{
					...scope,
					topics: [],
				},
			]) {
				const expected = []

				for (const organization_id of organizationIds) {
					expected.push({
						organization_id,
						...(await storeOf().counts({
							...person,
							...filter,
							organization_id,
						})),
					})
				}

				expect(
					await storeOf().countsMany({
						...person,
						...filter,
						organization_ids: organizationIds,
					}),
				).toEqual(expected)
			}
		}
	})
}
