import { expect, it } from 'vitest'
import { z } from 'zod'

import {
	ana,
	chatMessageReceived,
	fixtureDirectory,
	stayOverdue,
	stayReceived,
} from '@/notifications.fixture.js'
import { servicesFixture } from '@/services.fixture.js'

import type { NotificationPreferenceStore } from '@/preference/preference.store.js'
import { defineTopic } from '@/topic/topic.define.js'

/** One category and channel offered by the app and by every app. */
const noticePosted = defineTopic({
	audience: 'member',
	category: 'notice',
	channels: {
		inApp: true,
	},
	id: 'notice.posted',
	payload: z.object({}),
	recipients: 'listed',
})
const noticeBroadcast = defineTopic({
	category: 'notice',
	channels: {
		inApp: true,
	},
	id: 'notice.broadcast',
	payload: z.object({}),
	recipients: 'listed',
})

const stay = {
	custody_stay_id: 'cst_1',
	gear_name: 'Bike 12m',
}

type Channel = 'in_app' | 'push'

/**
 * What a switch silences and what it leaves alone, for Ana — a member and,
 * in `org_1` and `org_2`, one of the team. Run on every store: the rules
 * hold only if the store keeps the audiences and the organizations apart.
 *
 * `stores` answers the store of two processes; in memory, the same one.
 */
export function preferenceScopeCases(
	stores: () => [
		NotificationPreferenceStore,
		NotificationPreferenceStore,
	],
): void {
	async function setup() {
		const [store, otherStore] = stores()
		const { notifications, preferences } = await servicesFixture({
			recipients: {
				...fixtureDirectory,
				organizations: {
					org_1: [
						ana.user_id,
					],
					org_2: [
						ana.user_id,
					],
				},
			},
			stores: {
				preferences: store,
			},
			topics: [
				stayReceived,
				stayOverdue,
				chatMessageReceived,
				noticePosted,
				noticeBroadcast,
			],
		})
		let sent = 0

		await notifications.stores.pushDevices.register({
			at: new Date('2026-01-01T00:00:00.000Z'),
			audience: 'member',
			platform: 'apns',
			token: 'tok_ana',
			user_id: ana.user_id,
		})

		/** The console acts in an organization; the member, in none. */
		const scopeOf = (app: 'console' | 'member', organization?: string) => ({
			audience: app,
			organization_id: app === 'console' ? (organization ?? 'org_1') : null,
			user_id: ana.user_id,
		})
		const change = (
			scope: ReturnType<typeof scopeOf>,
			category: string,
			channel: Channel,
			enabled: boolean,
		) =>
			preferences.update({
				...scope,
				choices: [
					{
						category,
						channel,
						enabled,
					},
				],
			})
		const isOn = async (
			scope: ReturnType<typeof scopeOf>,
			category: string,
			channel: Channel,
		) =>
			(await preferences.list(scope)).find(
				(entry) => entry.category === category && entry.channel === channel,
			)?.enabled
		/** Sends to Ana as a member and as the team; the topics her inbox got. */
		const inboxOf = async (organization_id: string) => {
			sent += 1

			const before = notifications.stores.inbox.records.length

			notifications.service.send(stayReceived, {
				identifier: `member-${sent}`,
				organization_id,
				payload: stay,
				recipient_user_ids: [
					ana.user_id,
				],
			})
			notifications.service.send(stayOverdue, {
				identifier: `team-${sent}`,
				organization_id,
				payload: stay,
			})
			await notifications.flush()

			return notifications.stores.inbox.records
				.slice(before)
				.map((record) => record.topic)
				.sort()
		}
		const chatPushes = async (organization_id: string) => {
			sent += 1

			const before = notifications.stores.pushSender.sent.length

			notifications.service.send(chatMessageReceived, {
				identifier: `chat-${sent}`,
				organization_id,
				payload: {
					conversation_id: 'cnv_1',
					sender_name: 'Bia',
				},
				recipient_user_ids: [
					ana.user_id,
				],
			})
			await notifications.flush()

			return notifications.stores.pushSender.sent.length - before
		}

		return {
			change,
			chatPushes,
			inboxOf,
			isOn,
			otherStore,
			scopeOf,
			store,
		}
	}

	const both = [
		'custody.stay_overdue',
		'custody.stay_received',
	]

	it('keeps telling the team what the person turned off as a member, and the other way round', async () => {
		const { change, inboxOf, isOn, scopeOf } = await setup()

		await change(scopeOf('member'), 'custody', 'in_app', false)

		expect(await inboxOf('org_1')).toEqual([
			'custody.stay_overdue',
		])
		expect(await isOn(scopeOf('member'), 'custody', 'in_app')).toBe(false)
		expect(await isOn(scopeOf('console'), 'custody', 'in_app')).toBe(true)

		await change(scopeOf('member'), 'custody', 'in_app', true)
		await change(scopeOf('console'), 'custody', 'in_app', false)

		expect(await inboxOf('org_1')).toEqual([
			'custody.stay_received',
		])
		expect(await isOn(scopeOf('member'), 'custody', 'in_app')).toBe(true)
		expect(await isOn(scopeOf('console'), 'custody', 'in_app')).toBe(false)
	})

	it('turns a category off in one organization and not in another', async () => {
		const { change, inboxOf, isOn, scopeOf } = await setup()

		await change(scopeOf('console', 'org_1'), 'custody', 'in_app', false)

		expect(await inboxOf('org_1')).toEqual([
			'custody.stay_received',
		])
		expect(await inboxOf('org_2')).toEqual(both)
		expect(await isOn(scopeOf('console', 'org_2'), 'custody', 'in_app')).toBe(
			true,
		)
	})

	it('lets an organization’s choice override the person’s own there, in the same app only', async () => {
		const { change, inboxOf, scopeOf } = await setup()
		const own = {
			...scopeOf('console'),
			organization_id: null,
		}

		await change(own, 'custody', 'in_app', false)
		await change(scopeOf('console', 'org_1'), 'custody', 'in_app', true)

		expect(await inboxOf('org_1')).toEqual(both)
		expect(await inboxOf('org_2')).toEqual([
			'custody.stay_received',
		])

		await change(scopeOf('member'), 'custody', 'in_app', false)

		expect(await inboxOf('org_1')).toEqual([
			'custody.stay_overdue',
		])
	})

	it('shows one switch in both apps for a topic of every app, an organization overriding it', async () => {
		const { change, chatPushes, isOn, scopeOf } = await setup()

		await change(scopeOf('member'), 'chat', 'push', false)

		expect(await chatPushes('org_1')).toBe(0)
		expect(await isOn(scopeOf('member'), 'chat', 'push')).toBe(false)
		expect(await isOn(scopeOf('console'), 'chat', 'push')).toBe(false)

		await change(scopeOf('console', 'org_1'), 'chat', 'push', true)

		expect(await chatPushes('org_1')).toBe(1)
		expect(await chatPushes('org_2')).toBe(0)
		expect(await isOn(scopeOf('member'), 'chat', 'push')).toBe(false)
	})

	it('writes both keys of a category that mixes the app’s topics with those of every app, on only when both are', async () => {
		const { change, isOn, scopeOf, store } = await setup()
		const member = scopeOf('member')
		const console = {
			...scopeOf('console'),
			organization_id: null,
		}

		await change(member, 'notice', 'in_app', false)

		expect(
			(
				await store.findByUser({
					user_id: ana.user_id,
				})
			)
				.map((choice) => `${choice.audience}:${choice.enabled}`)
				.sort(),
		).toEqual([
			'member:false',
			'null:false',
		])
		expect(await isOn(console, 'notice', 'in_app')).toBe(false)

		// The console's switch holds the every-app topic only.
		await change(console, 'notice', 'in_app', true)

		expect(await isOn(console, 'notice', 'in_app')).toBe(true)
		expect(await isOn(member, 'notice', 'in_app')).toBe(false)

		await change(member, 'notice', 'in_app', true)

		expect(await isOn(member, 'notice', 'in_app')).toBe(true)
	})

	it('reads a choice stored without an audience as one for the topics of every app only', async () => {
		const { chatPushes, inboxOf, isOn, scopeOf, store } = await setup()

		for (const organization_id of [
			null,
			'org_1',
		]) {
			await store.save({
				choices: [
					{
						audience: null,
						category: 'custody',
						channel: 'in_app',
						enabled: false,
					},
					{
						audience: null,
						category: 'chat',
						channel: 'push',
						enabled: false,
					},
				],
				organization_id,
				user_id: ana.user_id,
			})
		}

		expect(await inboxOf('org_1')).toEqual(both)
		expect(await isOn(scopeOf('member'), 'custody', 'in_app')).toBe(true)
		expect(await isOn(scopeOf('console'), 'custody', 'in_app')).toBe(true)
		expect(await chatPushes('org_1')).toBe(0)
		expect(await isOn(scopeOf('member'), 'chat', 'push')).toBe(false)
	})

	it('keeps one row per switch across repeated changes', async () => {
		const { change, scopeOf, store } = await setup()

		for (const enabled of [
			false,
			false,
			true,
			false,
		]) {
			await change(scopeOf('member'), 'custody', 'in_app', enabled)
			await change(scopeOf('member'), 'chat', 'push', enabled)
			await change(scopeOf('console'), 'custody', 'in_app', enabled)
		}

		const stored = await store.findByUser({
			organization_id: 'org_1',
			user_id: ana.user_id,
		})

		expect(stored).toHaveLength(3)
		expect(stored.every((choice) => !choice.enabled)).toBe(true)
	})

	it('takes simultaneous changes of the same switches, in any order, without failing or repeating a row', async () => {
		const { otherStore, store } = await setup()
		const choices = [
			'custody',
			'events',
			'rental',
			'service',
		].flatMap((category) =>
			[
				'member',
				null,
			].map((audience) => ({
				audience,
				category,
				channel: 'push' as const,
				enabled: false,
			})),
		)

		await Promise.all(
			Array.from(
				{
					length: 40,
				},
				(_, index) =>
					(index % 2 ? store : otherStore).save({
						choices:
							index % 2
								? choices
								: [
										...choices,
									].reverse(),
						user_id: ana.user_id,
					}),
			),
		)

		const stored = await store.findByUser({
			user_id: ana.user_id,
		})

		expect(stored).toHaveLength(choices.length)
		expect(stored.every((choice) => !choice.enabled)).toBe(true)
	})
}
