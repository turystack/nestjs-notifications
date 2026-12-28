import { describe, expect, it } from 'vitest'

import { MemoryNotificationPreferenceStore } from '@/preference/memory.preference.store.js'

describe('MemoryNotificationPreferenceStore', () => {
	it('stores the choices, each replacing the one of its category and channel', async () => {
		const store = new MemoryNotificationPreferenceStore()

		await store.save({
			choices: [
				{
					audience: 'member',
					category: 'custody',
					channel: 'email',
					enabled: false,
				},
				{
					audience: null,
					category: 'chat',
					channel: 'push',
					enabled: false,
				},
			],
			user_id: 'usr_1',
		})
		await store.save({
			choices: [
				{
					audience: 'member',
					category: 'custody',
					channel: 'email',
					enabled: true,
				},
			],
			user_id: 'usr_1',
		})
		await store.save({
			choices: [
				{
					audience: 'member',
					category: 'custody',
					channel: 'email',
					enabled: false,
				},
			],
			user_id: 'usr_2',
		})

		expect(
			await store.findByUser({
				user_id: 'usr_1',
			}),
		).toEqual([
			{
				audience: 'member',
				category: 'custody',
				channel: 'email',
				enabled: true,
				organization_id: null,
				user_id: 'usr_1',
			},
			{
				audience: null,
				category: 'chat',
				channel: 'push',
				enabled: false,
				organization_id: null,
				user_id: 'usr_1',
			},
		])
		expect(
			await store.findByUsers({
				audience: 'member',
				category: 'custody',
				user_ids: [
					'usr_1',
					'usr_2',
				],
			}),
		).toEqual([
			expect.objectContaining({
				enabled: true,
				user_id: 'usr_1',
			}),
			expect.objectContaining({
				enabled: false,
				user_id: 'usr_2',
			}),
		])
	})

	it('keeps an organization’s choice apart from the person’s own, and reads it only for that organization', async () => {
		const store = new MemoryNotificationPreferenceStore()
		const choice = (enabled: boolean) => [
			{
				audience: 'console',
				category: 'billing',
				channel: 'email' as const,
				enabled,
			},
		]

		await store.save({
			choices: choice(false),
			user_id: 'usr_1',
		})
		await store.save({
			choices: choice(true),
			organization_id: 'org_1',
			user_id: 'usr_1',
		})
		await store.save({
			choices: choice(false),
			organization_id: 'org_2',
			user_id: 'usr_1',
		})

		expect(
			await store.findByUser({
				user_id: 'usr_1',
			}),
		).toEqual([
			expect.objectContaining({
				enabled: false,
				organization_id: null,
			}),
		])
		expect(
			await store.findByUser({
				organization_id: 'org_1',
				user_id: 'usr_1',
			}),
		).toEqual([
			expect.objectContaining({
				organization_id: null,
			}),
			expect.objectContaining({
				enabled: true,
				organization_id: 'org_1',
			}),
		])
		expect(
			await store.findByUsers({
				audience: 'console',
				category: 'billing',
				organization_id: 'org_2',
				user_ids: [
					'usr_1',
				],
			}),
		).toEqual([
			expect.objectContaining({
				organization_id: null,
			}),
			expect.objectContaining({
				organization_id: 'org_2',
			}),
		])
	})

	it('forgets every choice on clear', async () => {
		const store = new MemoryNotificationPreferenceStore()

		await store.save({
			choices: [
				{
					audience: 'member',
					category: 'custody',
					channel: 'email',
					enabled: false,
				},
			],
			user_id: 'usr_1',
		})
		store.clear()

		expect(
			await store.findByUser({
				user_id: 'usr_1',
			}),
		).toEqual([])
	})
})
