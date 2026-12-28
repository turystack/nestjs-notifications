import 'reflect-metadata'

import { describe, expect, it } from 'vitest'

import { memoryRepository } from '@/postgresql/postgresql.fixture.js'
import { PostgresqlNotificationPreferenceStore } from '@/postgresql/postgresql.preference.store.js'

function setup() {
	const table = memoryRepository({
		key: 'notification_preference_id',
	})

	return {
		rows: table.rows,
		store: new PostgresqlNotificationPreferenceStore(table.repository),
	}
}

describe('PostgresqlNotificationPreferenceStore', () => {
	it('saves each choice over the one of its category and channel, the last of a call winning', async () => {
		const { rows, store } = setup()

		await store.save({
			choices: [
				{
					audience: null,
					category: 'chat',
					channel: 'push',
					enabled: false,
				},
				{
					audience: null,
					category: 'chat',
					channel: 'email',
					enabled: false,
				},
				{
					audience: null,
					category: 'chat',
					channel: 'email',
					enabled: true,
				},
			],
			user_id: 'usr_ana',
		})
		await store.save({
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
		await store.save({
			choices: [],
			user_id: 'usr_ana',
		})

		expect(rows).toHaveLength(2)
		expect(
			await store.findByUser({
				user_id: 'usr_ana',
			}),
		).toEqual([
			{
				audience: null,
				category: 'chat',
				channel: 'email',
				enabled: true,
				organization_id: null,
				user_id: 'usr_ana',
			},
			{
				audience: null,
				category: 'chat',
				channel: 'push',
				enabled: true,
				organization_id: null,
				user_id: 'usr_ana',
			},
		])
	})

	it('reads the choices of several people for one category', async () => {
		const { store } = setup()

		for (const user_id of [
			'usr_ana',
			'usr_bia',
		]) {
			await store.save({
				choices: [
					{
						audience: null,
						category: 'chat',
						channel: 'push',
						enabled: false,
					},
					{
						audience: 'console',
						category: 'billing',
						channel: 'push',
						enabled: false,
					},
				],
				user_id,
			})
		}

		expect(
			await store.findByUsers({
				audience: null,
				category: 'chat',
				user_ids: [
					'usr_bia',
				],
			}),
		).toEqual([
			{
				audience: null,
				category: 'chat',
				channel: 'push',
				enabled: false,
				organization_id: null,
				user_id: 'usr_bia',
			},
		])
		expect(
			await store.findByUsers({
				audience: null,
				category: 'chat',
				user_ids: [],
			}),
		).toEqual([])
	})

	it('saves an organization’s choice in its own row, read beside the person’s own only for that organization', async () => {
		const { rows, store } = setup()
		const choices = (enabled: boolean) => [
			{
				audience: 'console',
				category: 'billing',
				channel: 'email' as const,
				enabled,
			},
		]

		await store.save({
			choices: choices(false),
			user_id: 'usr_ana',
		})
		await store.save({
			choices: choices(true),
			organization_id: 'org_1',
			user_id: 'usr_ana',
		})
		await store.save({
			choices: choices(false),
			organization_id: 'org_1',
			user_id: 'usr_ana',
		})

		expect(rows).toHaveLength(2)
		expect(
			(
				await store.findByUser({
					organization_id: 'org_1',
					user_id: 'usr_ana',
				})
			).map((choice) => [
				choice.organization_id,
				choice.enabled,
			]),
		).toEqual([
			[
				null,
				false,
			],
			[
				'org_1',
				false,
			],
		])
		expect(
			await store.findByUser({
				user_id: 'usr_ana',
			}),
		).toHaveLength(1)
		expect(
			await store.findByUsers({
				audience: 'console',
				category: 'billing',
				organization_id: 'org_2',
				user_ids: [
					'usr_ana',
				],
			}),
		).toEqual([
			expect.objectContaining({
				organization_id: null,
			}),
		])
	})
})
