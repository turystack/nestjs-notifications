import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import {
	ana,
	bia,
	carl,
	chatMessageReceived,
	fixtureDirectory,
	fixtureTopicList,
	stayReceived,
} from '@/notifications.fixture.js'
import {
	createNotificationsTestingModule,
	type NotificationsTestingOptions,
} from '@/testing.js'

import { MemoryNotificationRecipients } from '@/recipients/memory.recipients.js'
import { defineNotificationRecipients } from '@/recipients/recipients.define.js'
import { defineTopic } from '@/topic/topic.define.js'

/**
 * What an app asks of its notifications, from the `send` to what each person
 * gets — the cases a product has, not the pieces of the pipeline.
 */
function setup(overrides: Partial<NotificationsTestingOptions> = {}) {
	const logger = {
		error: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
	}

	return {
		...createNotificationsTestingModule({
			logger,
			recipients: fixtureDirectory,
			topics: fixtureTopicList,
			...overrides,
		}),
		logger,
	}
}

const stay = {
	custody_stay_id: 'cst_1',
	gear_name: 'Bike 12m',
}

/** A gear received, told to Ana by e-mail. */
function receiveStay(notifications: ReturnType<typeof setup>) {
	notifications.service.send(stayReceived, {
		identifier: 'cst_1',
		payload: stay,
		recipient_user_ids: [
			ana.user_id,
		],
	})
}

describe('a message in a group chat', () => {
	const participants = defineNotificationRecipients({
		id: 'chat.participants',
		input: z.object({
			conversation_id: z.string(),
		}),
		resolve: class {
			resolve(): string[] {
				return []
			}
		},
	})
	const messageSent = defineTopic({
		category: 'chat',
		channels: {
			push: (_translate, payload) => ({
				body: 'New message',
				open: `/chat/${payload.conversation_id}`,
				title: payload.sender_name,
			}),
		},
		id: 'chat.message_sent',
		notifyActor: false,
		payload: z.object({
			conversation_id: z.string(),
			sender_name: z.string(),
		}),
		recipients: participants,
	})

	async function chat(members: () => string[]) {
		const notifications = setup({
			recipientGroups: [
				{
					group: participants,
					resolver: {
						resolve: members,
					},
				},
			],
			topics: [
				messageSent,
			],
		})

		for (const person of [
			ana,
			bia,
			carl,
		]) {
			await notifications.stores.pushDevices.register({
				at: new Date('2026-01-01T00:00:00.000Z'),
				audience: 'member',
				platform: 'fcm',
				token: `token-${person.user_id}`,
				user_id: person.user_id,
			})
		}
		notifications.service.send(messageSent, {
			actor_user_id: ana.user_id,
			identifier: 'msg_1',
			payload: {
				conversation_id: 'cnv_1',
				sender_name: 'Ana',
			},
			recipients_input: {
				conversation_id: 'cnv_1',
			},
		})

		return notifications
	}
	const pushed = (notifications: Awaited<ReturnType<typeof chat>>) =>
		notifications.stores.pushSender.sent.map(({ device }) => device.user_id)

	it('pushes to everyone but its author, once, and keeps nothing in the inbox', async () => {
		const notifications = await chat(() => [
			ana.user_id,
			bia.user_id,
			carl.user_id,
		])
		const [request] = notifications.queued

		await notifications.flush()
		await notifications.pipeline.process(request as never)

		expect(pushed(notifications)).toEqual([
			bia.user_id,
			carl.user_id,
		])
		expect(notifications.stores.inbox.records).toEqual([])
	})

	it('reaches who joined between two attempts: the group is who is in it at delivery', async () => {
		const members = [
			ana.user_id,
			bia.user_id,
		]
		const notifications = await chat(() => members)
		const [request] = notifications.queued

		await notifications.flush()
		members.push(carl.user_id)
		await notifications.pipeline.process(request as never)

		expect(pushed(notifications)).toEqual([
			bia.user_id,
			carl.user_id,
		])
	})
})

describe('a notice that must arrive', () => {
	const sessionOverdue = defineTopic({
		audience: 'console',
		category: 'custody',
		channels: {
			inApp: true,
		},
		id: 'custody.session_overdue',
		mandatory: true,
		payload: z.object({}),
		recipients: 'team',
	})
	const stayNoted = defineTopic({
		audience: 'console',
		category: 'custody',
		channels: {
			inApp: true,
		},
		id: 'custody.stay_noted',
		payload: z.object({}),
		recipients: 'team',
	})

	it('reaches the person who turned the whole category off, and the optional ones of it do not', async () => {
		const notifications = setup({
			topics: [
				sessionOverdue,
				stayNoted,
			],
		})

		await notifications.stores.preferences.save({
			choices: [
				'email',
				'in_app',
				'push',
				'whatsapp',
			].map((channel) => ({
				audience: 'console',
				category: 'custody',
				channel: channel as 'email',
				enabled: false,
			})),
			user_id: ana.user_id,
		})

		for (const topic of [
			sessionOverdue,
			stayNoted,
		]) {
			notifications.service.send(topic, {
				identifier: 'ses_1',
				organization_id: 'org_1',
				payload: {},
			})
		}
		await notifications.flush()

		expect(
			notifications.stores.inbox.records.map(
				({ topic, user_id }) => `${topic} → ${user_id}`,
			),
		).toEqual([
			'custody.session_overdue → usr_ana',
			'custody.session_overdue → usr_bia',
			'custody.stay_noted → usr_bia',
		])
	})
})

describe('a permission taken between the send and the delivery', () => {
	it('leaves the person out: who holds it is read when it is delivered', async () => {
		const payoutFailed = defineTopic({
			audience: 'console',
			category: 'finance',
			channels: {
				inApp: true,
			},
			id: 'billing.payout_failed',
			payload: z.object({}),
			permission: 'console:payout.read',
			recipients: 'team',
		})
		const directoryWith = (holders: string[]) =>
			new MemoryNotificationRecipients({
				...fixtureDirectory,
				permissions: Object.fromEntries(
					holders.map((userId) => [
						userId,
						[
							'console:payout.read',
						],
					]),
				),
			})
		let directory = directoryWith([
			ana.user_id,
			bia.user_id,
		])
		const notifications = setup({
			recipients: {
				findOrganizationTeam: (input) => directory.findOrganizationTeam(input),
				findTeamOwners: (input) => directory.findTeamOwners(input),
				findUsers: (input) => directory.findUsers(input),
				findWorkspaceTeam: (input) => directory.findWorkspaceTeam(input),
			},
			topics: [
				payoutFailed,
			],
		})

		notifications.service.send(payoutFailed, {
			identifier: 'pyo_1',
			organization_id: 'org_1',
			payload: {},
		})
		directory = directoryWith([
			ana.user_id,
		])
		await notifications.flush()

		expect(
			notifications.stores.inbox.records.map(({ user_id }) => user_id),
		).toEqual([
			ana.user_id,
		])
	})
})

describe('sentOf, in a use-case’s test', () => {
	it('is what the use-case sent for the topic, flushed or not, until reset', async () => {
		const notifications = setup()

		receiveStay(notifications)
		notifications.service.send(chatMessageReceived, {
			identifier: 'msg_1',
			payload: {
				conversation_id: 'cnv_1',
				sender_name: 'Ana',
			},
			recipient_user_ids: [
				bia.user_id,
			],
		})
		await notifications.flush()

		const [sent, ...others] = notifications.sentOf(stayReceived)

		expect(others).toEqual([])
		// Typed by the topic: no cast to read the gear.
		expect(sent?.payload.gear_name).toBe('Bike 12m')
		expect(sent?.identifier).toBe('cst_1')

		notifications.reset()
		expect(notifications.sentOf(stayReceived)).toEqual([])
	})
})
