import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { NotificationPreferenceInvalidError } from '@/notifications.errors.js'
import { servicesFixture } from '@/services.fixture.js'

import { MemoryNotificationPreferenceStore } from '@/preference/memory.preference.store.js'
import { preferenceScopeCases } from '@/preference/preference.scopes.fixture.js'
import { defineTopic } from '@/topic/topic.define.js'

describe('NotificationPreferenceService', () => {
	it('lists the effective switches of the topics of the audience and of every app', async () => {
		const { preferences } = await servicesFixture()

		const member = await preferences.list({
			audience: 'member',
			user_id: 'usr_ana',
		})

		expect(member.map((entry) => `${entry.category}.${entry.channel}`)).toEqual(
			[
				'chat.push',
				'custody.in_app',
				'custody.email',
				'custody.push',
			],
		)
		expect(member.every((entry) => entry.enabled)).toBe(true)
	})

	it('lists the mandatory topics of the audience and of every app apart, as always sent', async () => {
		const { preferences } = await servicesFixture()

		expect(
			preferences.always({
				audience: 'member',
			}),
		).toEqual([
			{
				category: 'iam',
				channels: [
					'email',
					'whatsapp',
				],
				topic: 'iam.code_requested',
			},
		])
		expect(
			preferences
				.always({
					audience: 'console',
				})
				.map(({ topic }) => topic),
		).toEqual([
			'billing.invoice_overdue',
			'iam.code_requested',
		])
		expect(preferences.always({}).map(({ topic }) => topic)).toEqual([
			'billing.invoice_overdue',
			'iam.code_requested',
		])
	})

	it('saves the choices and answers the effective list', async () => {
		const { notifications, preferences } = await servicesFixture()

		const updated = await preferences.update({
			audience: 'member',
			choices: [
				{
					category: 'chat',
					channel: 'push',
					enabled: false,
				},
			],
			user_id: 'usr_ana',
		})

		expect(updated.find((entry) => entry.category === 'chat')).toEqual({
			category: 'chat',
			channel: 'push',
			enabled: false,
		})
		expect(
			await notifications.stores.preferences.findByUser({
				user_id: 'usr_ana',
			}),
		).toHaveLength(1)
	})

	it('refuses a pair that is no switch of the audience — none offers it, or only a mandatory topic — saving nothing', async () => {
		const { notifications, preferences } = await servicesFixture()

		for (const [choice, reason] of [
			[
				{
					category: 'chat',
					channel: 'email',
					enabled: false,
				},
				'unknown',
			],
			[
				{
					category: 'billing',
					channel: 'in_app',
					enabled: false,
				},
				'unknown',
			],
			[
				{
					category: 'iam',
					channel: 'email',
					enabled: false,
				},
				'mandatory',
			],
		] as const) {
			const refused = await preferences
				.update({
					audience: 'member',
					choices: [
						{
							category: 'chat',
							channel: 'push',
							enabled: false,
						},
						choice,
					],
					user_id: 'usr_ana',
				})
				.catch((error: unknown) => error)

			expect(refused).toBeInstanceOf(NotificationPreferenceInvalidError)
			expect(refused).toMatchObject({
				category: choice.category,
				channel: choice.channel,
				reason,
			})
		}

		expect(
			await notifications.stores.preferences.findByUser({
				user_id: 'usr_ana',
			}),
		).toEqual([])
	})

	it('reads and saves an organization’s switches over the person’s own, leaving the own untouched', async () => {
		const { preferences } = await servicesFixture()

		await preferences.update({
			audience: 'member',
			choices: [
				{
					category: 'chat',
					channel: 'push',
					enabled: false,
				},
			],
			user_id: 'usr_ana',
		})

		const organization = await preferences.update({
			audience: 'member',
			choices: [
				{
					category: 'chat',
					channel: 'push',
					enabled: true,
				},
			],
			organization_id: 'org_1',
			user_id: 'usr_ana',
		})
		const own = await preferences.list({
			audience: 'member',
			user_id: 'usr_ana',
		})
		const other = await preferences.list({
			audience: 'member',
			organization_id: 'org_2',
			user_id: 'usr_ana',
		})
		const chatPush = (entries: typeof own) =>
			entries.find(
				(entry) => entry.category === 'chat' && entry.channel === 'push',
			)?.enabled

		expect(chatPush(organization)).toBe(true)
		expect(chatPush(own)).toBe(false)
		expect(chatPush(other)).toBe(false)
	})
})

describe('the switches of a team topic with a permission', () => {
	const teamTopic = (id: string, mandatory = false) =>
		defineTopic({
			audience: 'console',
			category: 'finance',
			channels: {
				inApp: true,
			},
			id,
			mandatory,
			payload: z.object({}),
			permission: 'console:payout.read',
			recipients: 'team',
		})
	const topics = [
		teamTopic('billing.payout_sent'),
		teamTopic('billing.payout_failed', true),
		defineTopic({
			audience: 'console',
			category: 'chat',
			channels: {
				inApp: true,
			},
			id: 'chat.mentioned',
			payload: z.object({}),
			recipients: 'listed',
		}),
	]
	const financeOff = {
		category: 'finance',
		channel: 'in_app' as const,
		enabled: false,
	}
	const scopeOf = (holds: boolean) => ({
		audience: 'console',
		can: (permission: string) => holds && permission === 'console:payout.read',
		organization_id: 'org_1',
		user_id: 'usr_ana',
	})

	it('offers neither a switch nor an always line to who does not hold it', async () => {
		const { preferences } = await servicesFixture({
			topics,
		})
		const categoriesOf = async (holds: boolean) =>
			(await preferences.list(scopeOf(holds))).map(({ category }) => category)

		expect(await categoriesOf(false)).toEqual([
			'chat',
		])
		expect(preferences.always(scopeOf(false))).toEqual([])
		expect(await categoriesOf(true)).toEqual([
			'chat',
			'finance',
		])
		expect(preferences.always(scopeOf(true)).map(({ topic }) => topic)).toEqual(
			[
				'billing.payout_failed',
			],
		)
	})

	it('takes a switch read before the permission was taken, without showing it, and counts it again when it comes back', async () => {
		const { preferences } = await servicesFixture({
			topics,
		})

		expect(
			await preferences.update({
				...scopeOf(false),
				choices: [
					financeOff,
				],
			}),
		).toEqual([
			{
				category: 'chat',
				channel: 'in_app',
				enabled: true,
			},
		])
		expect(await preferences.list(scopeOf(true))).toContainEqual(financeOff)
	})
})

describe('the scope of a switch, on the memory store', () => {
	let store: MemoryNotificationPreferenceStore

	beforeEach(() => {
		store = new MemoryNotificationPreferenceStore()
	})

	preferenceScopeCases(() => [
		store,
		store,
	])
})
