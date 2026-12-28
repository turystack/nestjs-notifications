import { isLogged } from '@turystack/exceptions'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import type { NotificationRequest } from '@/notification.event.js'
import {
	NotificationDeliveryBusyError,
	NotificationI18nMissingError,
	NotificationRecipientsInvalidError,
	NotificationRecipientsUnavailableError,
	NotificationRenderError,
	NotificationTopicUnknownError,
	NotificationTransportError,
} from '@/notifications.errors.js'
import {
	ana,
	bia,
	carl,
	chatMessageReceived,
	codeRequested,
	fixtureDirectory,
	fixtureTopicList,
	invoiceOverdue,
	stayOverdue,
	stayReceived,
} from '@/notifications.fixture.js'
import type { NotificationsLogger } from '@/notifications.runtime.js'
import {
	createNotificationsTestingModule,
	type NotificationsTestingOptions,
} from '@/testing.js'

import type { EmailTransport } from '@/email/transports/transport.interface.js'
import { defineNotificationRecipients } from '@/recipients/recipients.define.js'
import { defineTopic } from '@/topic/topic.define.js'

const stayPayload = {
	custody_stay_id: 'cst_1',
	gear_name: 'Bike 12m',
}

function setup(overrides: Partial<NotificationsTestingOptions> = {}) {
	const logger = {
		error: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
	} satisfies NotificationsLogger
	const notifications = createNotificationsTestingModule({
		logger,
		recipients: fixtureDirectory,
		topics: fixtureTopicList,
		...overrides,
	})

	return {
		...notifications,
		logger,
	}
}

/** A request as it arrives from the bus, for the topic of the stay. */
function stayRequest(
	overrides: Partial<NotificationRequest> = {},
): NotificationRequest {
	return {
		identifier: 'cst_1',
		payload: stayPayload,
		recipients: {
			contacts: [],
			kind: 'people',
			user_ids: [
				ana.user_id,
			],
		},
		topic: stayReceived.id,
		workspace_id: 'wsp_1',
		...overrides,
	}
}

describe('NotificationPipeline — every channel of a topic', () => {
	it('records the inbox row, tells the open inbox, sends the e-mail and a push to each device', async () => {
		const notifications = setup()
		const { inbox, pushDevices, pushSender, realtime } = notifications.stores

		await pushDevices.register({
			at: new Date('2026-01-01T00:00:00.000Z'),
			audience: 'member',
			platform: 'apns',
			token: 'apns-token-1',
			user_id: ana.user_id,
		})
		await pushDevices.register({
			at: new Date('2026-01-01T00:00:00.000Z'),
			audience: 'member',
			platform: 'fcm',
			token: 'fcm-token-1',
			user_id: ana.user_id,
		})

		const processed = await notifications.pipeline.process(stayRequest())

		expect(inbox.records).toEqual([
			{
				actor_user_id: null,
				audience: 'member',
				category: 'custody',
				created_at: new Date('2026-01-01T00:00:00.000Z'),
				dismissed_at: null,
				key: 'custody.stay_received:usr_ana:cst_1',
				notification_id: 'notification-1',
				organization_id: null,
				payload: stayPayload,
				read_at: null,
				topic: 'custody.stay_received',
				user_id: 'usr_ana',
				workspace_id: 'wsp_1',
			},
		])
		expect(realtime.published).toEqual([
			{
				channel: '/user/usr-ana',
				event: {
					audience: 'member',
					category: 'custody',
					notification_id: 'notification-1',
					organization_id: null,
					topic: 'custody.stay_received',
					type: 'notification.created',
					workspace_id: 'wsp_1',
				},
			},
		])
		expect(notifications.emails).toEqual([
			expect.objectContaining({
				locale: 'pt-BR',
				subject: 'custody.stay_received.subject',
				template: 'custody.stay_received',
				to: [
					'ana@acme.com',
				],
			}),
		])
		expect(
			pushSender.sent.map(({ device, ...push }) => [
				device.token,
				push,
			]),
		).toEqual([
			[
				'apns-token-1',
				{
					body: 'Bike 12m',
					messageId: 'memory-1',
					notification_id: 'notification-1',
					open: '/custody/stays/cst_1',
					title: 'custody.stay_received.title',
					topic: 'custody.stay_received',
				},
			],
			[
				'fcm-token-1',
				expect.objectContaining({
					messageId: 'memory-2',
				}),
			],
		])
		expect(processed.deliveries).toEqual([
			{
				channel: 'email',
				key: 'email:custody.stay_received:usr_ana:cst_1',
				outcome: 'sent',
			},
			{
				channel: 'push',
				key: 'push:custody.stay_received:push-device-1:cst_1',
				outcome: 'sent',
			},
			{
				channel: 'push',
				key: 'push:custody.stay_received:push-device-2:cst_1',
				outcome: 'sent',
			},
		])
		expect(notifications.stores.deliveries.deliveries).toEqual([
			expect.objectContaining({
				attempts: 1,
				channel: 'email',
				provider_message_id: 'memory-1',
				recipient: 'usr_ana',
				status: 'sent',
				user_id: 'usr_ana',
				workspace_id: 'wsp_1',
			}),
			expect.objectContaining({
				channel: 'push',
				recipient: 'push-device-1',
				status: 'sent',
			}),
			expect.objectContaining({
				channel: 'push',
				recipient: 'push-device-2',
				status: 'sent',
			}),
		])
	})

	it('reaches a chat topic only by push: no inbox, no e-mail', async () => {
		const notifications = setup()

		await notifications.stores.pushDevices.register({
			at: new Date(),
			audience: 'member',
			platform: 'fcm',
			token: 'fcm-token-1',
			user_id: bia.user_id,
		})
		await notifications.pipeline.process({
			identifier: 'msg_1',
			payload: {
				conversation_id: 'cnv_1',
				sender_name: 'Ana',
			},
			recipients: {
				contacts: [],
				kind: 'people',
				user_ids: [
					bia.user_id,
				],
			},
			topic: chatMessageReceived.id,
			workspace_id: null,
		})

		expect(notifications.stores.inbox.records).toEqual([])
		expect(notifications.emails).toEqual([])
		expect(notifications.stores.realtime.published).toEqual([])
		expect(notifications.stores.pushSender.sent).toEqual([
			expect.objectContaining({
				body: 'chat.message_received.body',
				notification_id: null,
				open: '/chat/cnv_1',
				title: 'Ana',
			}),
		])
	})

	it('skips the channels a person has no address for', async () => {
		const notifications = setup()

		await notifications.pipeline.process({
			identifier: 'inv_1',
			payload: {
				invoice_number: 'INV-1',
			},
			recipients: {
				contacts: [],
				kind: 'people',
				user_ids: [
					bia.user_id,
					carl.user_id,
				],
			},
			topic: invoiceOverdue.id,
			workspace_id: null,
		})

		// Bia has no number: only her inbox row. Carl has both.
		expect(notifications.whatsApp.map(({ to }) => to)).toEqual([
			'5511912345678',
		])
		expect(
			notifications.stores.inbox.records.map(({ user_id }) => user_id),
		).toEqual([
			'usr_bia',
			'usr_carl',
		])
	})
})

describe('NotificationPipeline — recipients', () => {
	it('resolves the team of an organization through the port, each person once', async () => {
		const notifications = setup()

		await notifications.pipeline.process(
			stayRequest({
				recipients: {
					kind: 'organization',
					organization_id: 'org_1',
				},
			}),
		)

		expect(
			notifications.stores.inbox.records.map(({ user_id }) => user_id),
		).toEqual([
			'usr_ana',
			'usr_bia',
		])
	})

	it('resolves the team of a workspace, leaving out whom the port does not return', async () => {
		const notifications = setup()

		await notifications.pipeline.process(
			stayRequest({
				recipients: {
					kind: 'workspace',
					workspace_id: 'wsp_1',
				},
			}),
		)

		expect(
			notifications.stores.inbox.records.map(({ user_id }) => user_id),
		).toEqual([
			'usr_bia',
			'usr_carl',
		])
	})

	it('reaches a contact without an account by e-mail and WhatsApp, never the inbox', async () => {
		const notifications = setup()

		await notifications.pipeline.process({
			identifier: 'otp_1',
			payload: {
				code: '482913',
			},
			recipients: {
				contacts: [
					{
						email: 'new@acme.com',
						locale: 'en',
						phone: '5511987650000',
					},
				],
				kind: 'people',
				user_ids: [],
			},
			topic: codeRequested.id,
			workspace_id: null,
		})

		expect(notifications.emails.map(({ to }) => to)).toEqual([
			[
				'new@acme.com',
			],
		])
		expect(notifications.whatsApp.map(({ to }) => to)).toEqual([
			'5511987650000',
		])
		expect(
			notifications.stores.deliveries.deliveries.map(({ key }) => key),
		).toEqual([
			'email:iam.code_requested:new@acme.com:otp_1',
			'whatsapp:iam.code_requested:5511987650000:otp_1',
		])
		expect(notifications.stores.inbox.records).toEqual([])
	})

	describe('a team topic with a permission', () => {
		const payoutFailed = (mandatory: boolean, notifyActor = true) =>
			defineTopic({
				audience: 'console',
				category: 'finance',
				channels: {
					inApp: true,
				},
				id: 'billing.payout_failed',
				mandatory,
				notifyActor,
				payload: z.object({}),
				permission: 'console:payout.read',
				recipients: 'team',
			})
		const holdsBia = {
			[bia.user_id]: [
				'console:payout.read',
			],
		}
		const deliver = async (
			topic: ReturnType<typeof payoutFailed>,
			permissions: Record<string, string[]>,
			scope: {
				actor_user_id?: string
				organization_id: string
				workspace_id?: string
			},
		) => {
			const notifications = setup({
				recipients: {
					...fixtureDirectory,
					owners: {
						org_1: [
							carl.user_id,
						],
					},
					permissions,
				},
				topics: [
					topic,
				],
			})

			notifications.service.send(topic, {
				identifier: 'pyo_1',
				payload: {},
				...scope,
			})
			await notifications.flush()

			return {
				inbox: notifications.stores.inbox.records.map(({ user_id }) => user_id),
				warn: notifications.logger.warn,
			}
		}

		it('reaches only who holds it, in the organization and in the workspace', async () => {
			for (const scope of [
				{
					organization_id: 'org_1',
				},
				{
					organization_id: 'org_1',
					workspace_id: 'wsp_1',
				},
			]) {
				const { inbox } = await deliver(payoutFailed(false), holdsBia, scope)

				expect(inbox).toEqual([
					bia.user_id,
				])
			}
		})

		it('still leaves out the actor who holds it, without calling the owners', async () => {
			const { inbox, warn } = await deliver(
				payoutFailed(true, false),
				holdsBia,
				{
					actor_user_id: bia.user_id,
					organization_id: 'org_1',
				},
			)

			expect(inbox).toEqual([])
			expect(warn).not.toHaveBeenCalled()
		})

		it('says in the log that nobody holds it, and reaches no one when it is optional', async () => {
			const { inbox, warn } = await deliver(
				payoutFailed(false),
				{},
				{
					organization_id: 'org_1',
				},
			)

			expect(inbox).toEqual([])
			expect(warn).toHaveBeenCalledExactlyOnceWith('notification team empty', {
				mandatory: false,
				organization_id: 'org_1',
				owners: 0,
				permission: 'console:payout.read',
				topic: 'billing.payout_failed',
				workspace_id: null,
			})
		})

		it('goes to the owners of the organization when it is mandatory and nobody holds it', async () => {
			const { inbox, warn } = await deliver(
				payoutFailed(true),
				{},
				{
					organization_id: 'org_1',
					workspace_id: 'wsp_1',
				},
			)

			expect(inbox).toEqual([
				carl.user_id,
			])
			expect(warn).toHaveBeenCalledWith(
				'notification team empty',
				expect.objectContaining({
					owners: 1,
					workspace_id: 'wsp_1',
				}),
			)
		})
	})

	it('fails without the recipients port when people must be resolved — retried, not dropped', async () => {
		const notifications = setup({
			recipients: {
				findOrganizationTeam: async () => [],
				findTeamOwners: async () => [],
				findUsers: async () => [],
				findWorkspaceTeam: async () => [],
			},
		})
		const runtime = (
			notifications.pipeline as unknown as {
				_runtime: {
					recipients: () => unknown
				}
			}
		)._runtime

		runtime.recipients = () => undefined

		const error = await notifications.pipeline
			.process(stayRequest())
			.catch((caught: unknown) => caught)

		expect(error).toBeInstanceOf(NotificationRecipientsUnavailableError)
		expect(notifications.logger.error).toHaveBeenCalledWith(
			'notification failed',
			{
				code: 'notifications.recipients_unavailable',
				topic: 'custody.stay_received',
			},
		)
		expect(isLogged(error)).toBe(true)
	})

	it('skips a person whose stored number is no number, and says why', async () => {
		const notifications = setup({
			recipients: {
				users: [
					{
						...carl,
						phone: '123',
					},
				],
			},
		})

		await notifications.pipeline.process({
			identifier: 'inv_1',
			payload: {
				invoice_number: 'INV-1',
			},
			recipients: {
				contacts: [],
				kind: 'people',
				user_ids: [
					carl.user_id,
				],
			},
			topic: invoiceOverdue.id,
			workspace_id: null,
		})

		expect(notifications.whatsApp).toEqual([])
		expect(notifications.logger.info).toHaveBeenCalledWith(
			'notification skipped',
			{
				channel: 'whatsapp',
				reason: 'phone_invalid',
				topic: 'billing.invoice_overdue',
				user_id: 'usr_carl',
			},
		)
	})
})

describe('NotificationPipeline — a recipient group and the actor', () => {
	class ParticipantsResolver {
		resolve(): string[] {
			return []
		}
	}

	const participants = defineNotificationRecipients({
		id: 'event.participants',
		input: z.object({
			event_id: z.string(),
			// Runs in the worker: the input reaches the resolver parsed.
			limit: z.coerce.number().default(10),
		}),
		resolve: ParticipantsResolver,
	})
	const eventChanged = defineTopic({
		audience: 'member',
		category: 'event',
		channels: {
			inApp: true,
		},
		id: 'event.changed',
		notifyActor: false,
		payload: z.object({
			event_name: z.string(),
		}),
		recipients: participants,
	})

	function groupSetup(
		resolve: (
			input: unknown,
			scope: unknown,
		) => Promise<readonly string[]> | readonly string[],
	) {
		const resolver = {
			resolve: vi.fn(resolve),
		}
		const notifications = setup({
			recipientGroups: [
				{
					group: participants,
					resolver,
				},
			],
			topics: [
				...fixtureTopicList,
				eventChanged,
			],
		})

		return {
			...notifications,
			resolver,
		}
	}

	it('resolves the group in the worker, after the send — never in the use-case', async () => {
		const notifications = groupSetup(() => [
			ana.user_id,
			bia.user_id,
			ana.user_id,
			'',
		])

		notifications.service.send(eventChanged, {
			identifier: 'evt_1',
			organization_id: 'org_1',
			payload: {
				event_name: 'Downwind',
			},
			recipients_input: {
				event_id: 'evt_1',
			},
			workspace_id: 'wsp_1',
		})

		// Published, not resolved: the use-case's transaction never reads the group.
		expect(notifications.resolver.resolve).not.toHaveBeenCalled()
		expect(notifications.queued[0]?.recipients).toEqual({
			group: 'event.participants',
			input: {
				event_id: 'evt_1',
			},
			kind: 'group',
		})

		await notifications.flush()

		expect(notifications.resolver.resolve).toHaveBeenCalledWith(
			{
				event_id: 'evt_1',
				limit: 10,
			},
			{
				organization_id: 'org_1',
				workspace_id: 'wsp_1',
			},
		)
		expect(
			notifications.stores.inbox.records.map(({ user_id }) => user_id),
		).toEqual([
			'usr_ana',
			'usr_bia',
		])
	})

	it('leaves the actor out on a topic with notifyActor: false, and keeps them on any other', async () => {
		const notifications = groupSetup(() => [
			ana.user_id,
			bia.user_id,
		])

		notifications.service.send(eventChanged, {
			actor_user_id: ana.user_id,
			identifier: 'evt_1',
			payload: {
				event_name: 'Downwind',
			},
			recipients_input: {
				event_id: 'evt_1',
			},
		})
		notifications.service.send(stayReceived, {
			actor_user_id: ana.user_id,
			identifier: 'cst_1',
			payload: stayPayload,
			recipient_user_ids: [
				ana.user_id,
			],
		})
		await notifications.flush()

		expect(
			notifications.stores.inbox.records.map(
				({ topic, user_id }) => `${topic}:${user_id}`,
			),
		).toEqual([
			'event.changed:usr_bia',
			'custody.stay_received:usr_ana',
		])
	})

	it('leaves the actor out of a team too', async () => {
		const notifications = setup({
			topics: [
				stayOverdue,
			],
		})

		await notifications.pipeline.process(
			stayRequest({
				actor_user_id: bia.user_id,
				recipients: {
					kind: 'organization',
					organization_id: 'org_1',
				},
				topic: stayOverdue.id,
			}),
		)

		expect(
			notifications.stores.inbox.records.map(({ user_id }) => user_id),
		).toEqual([
			'usr_ana',
		])
	})

	it('reaches nobody — and asks the port nothing — when the group resolves to no one', async () => {
		const findUsers = vi.fn(async () => [])
		const notifications = groupSetup(async () => [])
		const runtime = (
			notifications.pipeline as unknown as {
				_runtime: {
					recipients: () => unknown
				}
			}
		)._runtime

		runtime.recipients = () => ({
			findUsers,
		})

		const processed = await notifications.pipeline.process({
			identifier: 'evt_1',
			payload: {
				event_name: 'Downwind',
			},
			recipients: {
				group: 'event.participants',
				input: {
					event_id: 'evt_1',
				},
				kind: 'group',
			},
			topic: eventChanged.id,
			workspace_id: null,
		})

		expect(processed.notifications).toEqual([])
		expect(findUsers).not.toHaveBeenCalled()
	})

	it.each<
		[
			string,
			Partial<NotificationRequest>,
			() => unknown,
			string,
		]
	>([
		[
			'a group that is not the topic’s',
			{
				recipients: {
					group: 'event.other',
					input: {},
					kind: 'group',
				},
			},
			() => [],
			'group',
		],
		[
			'a resolver that answers no list',
			{},
			() => 'usr_ana',
			'group_result',
		],
	])(
		'fails on %s — retried, not dropped',
		async (_label, overrides, resolve, reason) => {
			const notifications = groupSetup(resolve as never)

			const error = await notifications.pipeline
				.process({
					identifier: 'evt_1',
					payload: {
						event_name: 'Downwind',
					},
					recipients: {
						group: 'event.participants',
						input: {
							event_id: 'evt_1',
						},
						kind: 'group',
					},
					topic: eventChanged.id,
					workspace_id: null,
					...overrides,
				})
				.catch((caught: unknown) => caught)

			expect(error).toBeInstanceOf(NotificationRecipientsInvalidError)
			expect(error).toMatchObject({
				reason,
			})
		},
	)

	it('fails a group whose resolver this process lost — retried, not dropped', async () => {
		const notifications = groupSetup(() => [])
		const runtime = (
			notifications.pipeline as unknown as {
				_runtime: {
					recipientGroup: () => unknown
				}
			}
		)._runtime

		runtime.recipientGroup = () => undefined

		const error = await notifications.pipeline
			.process({
				identifier: 'evt_1',
				payload: {
					event_name: 'Downwind',
				},
				recipients: {
					group: 'event.participants',
					input: {
						event_id: 'evt_1',
					},
					kind: 'group',
				},
				topic: eventChanged.id,
				workspace_id: null,
			})
			.catch((caught: unknown) => caught)

		expect(error).toBeInstanceOf(NotificationRecipientsUnavailableError)
	})
})

describe('NotificationPipeline — preferences', () => {
	it('leaves out the channels a person turned off for the category', async () => {
		const notifications = setup()

		await notifications.stores.preferences.save({
			choices: [
				{
					audience: 'member',
					category: 'custody',
					channel: 'email',
					enabled: false,
				},
				{
					audience: 'member',
					category: 'custody',
					channel: 'in_app',
					enabled: false,
				},
			],
			user_id: ana.user_id,
		})
		await notifications.pipeline.process(
			stayRequest({
				recipients: {
					contacts: [],
					kind: 'people',
					user_ids: [
						ana.user_id,
						bia.user_id,
					],
				},
			}),
		)

		expect(notifications.emails.map(({ to }) => to)).toEqual([
			[
				'bia@acme.com',
			],
		])
		expect(
			notifications.stores.inbox.records.map(({ user_id }) => user_id),
		).toEqual([
			'usr_bia',
		])
		// Ana's inbox stayed closed: no row, nothing to refresh.
		expect(
			notifications.stores.realtime.published.map(({ channel }) => channel),
		).toEqual([
			'/user/usr-bia',
		])
	})

	it('applies the organization’s choices over the person’s own, and keeps the organization and the actor on the row', async () => {
		const notifications = setup()

		// Off everywhere, on again for org_1; and off for org_2 only.
		await notifications.stores.preferences.save({
			choices: [
				{
					audience: 'member',
					category: 'custody',
					channel: 'email',
					enabled: false,
				},
			],
			user_id: ana.user_id,
		})
		await notifications.stores.preferences.save({
			choices: [
				{
					audience: 'member',
					category: 'custody',
					channel: 'email',
					enabled: true,
				},
			],
			organization_id: 'org_1',
			user_id: ana.user_id,
		})
		await notifications.stores.preferences.save({
			choices: [
				{
					audience: 'member',
					category: 'custody',
					channel: 'in_app',
					enabled: false,
				},
			],
			organization_id: 'org_2',
			user_id: ana.user_id,
		})

		await notifications.pipeline.process(
			stayRequest({
				actor_user_id: 'usr_bia',
				identifier: 'cst_org_1',
				organization_id: 'org_1',
			}),
		)
		await notifications.pipeline.process(
			stayRequest({
				identifier: 'cst_none',
			}),
		)
		await notifications.pipeline.process(
			stayRequest({
				identifier: 'cst_org_2',
				organization_id: 'org_2',
			}),
		)

		// The e-mail goes only where org_1 turned it on again; org_2 and no
		// organization keep the person's own "off".
		expect(notifications.emails.map(({ to }) => to)).toEqual([
			[
				'ana@acme.com',
			],
		])
		expect(
			notifications.stores.inbox.records.map((record) => [
				record.key,
				record.organization_id,
				record.actor_user_id,
			]),
		).toEqual([
			[
				'custody.stay_received:usr_ana:cst_org_1',
				'org_1',
				'usr_bia',
			],
			[
				'custody.stay_received:usr_ana:cst_none',
				null,
				null,
			],
		])
		expect(notifications.stores.realtime.published[0]?.event).toMatchObject({
			organization_id: 'org_1',
		})
	})

	it('ignores the choice for a mandatory topic', async () => {
		const notifications = setup()

		await notifications.stores.preferences.save({
			choices: [
				{
					audience: 'console',
					category: 'billing',
					channel: 'whatsapp',
					enabled: false,
				},
				{
					audience: 'console',
					category: 'billing',
					channel: 'in_app',
					enabled: false,
				},
			],
			user_id: carl.user_id,
		})
		await notifications.pipeline.process({
			identifier: 'inv_1',
			payload: {
				invoice_number: 'INV-1',
			},
			recipients: {
				contacts: [],
				kind: 'people',
				user_ids: [
					carl.user_id,
				],
			},
			topic: invoiceOverdue.id,
			workspace_id: null,
		})

		expect(notifications.whatsApp).toHaveLength(1)
		expect(notifications.stores.inbox.records).toHaveLength(1)
	})
})

describe('NotificationPipeline — once per fact', () => {
	it('records one inbox row and sends each delivery once across redeliveries', async () => {
		const notifications = setup()

		await notifications.stores.pushDevices.register({
			at: new Date(),
			audience: 'member',
			platform: 'apns',
			token: 'apns-token-1',
			user_id: ana.user_id,
		})
		await notifications.pipeline.process(stayRequest())

		const again = await notifications.pipeline.process(stayRequest())

		expect(notifications.stores.inbox.records).toHaveLength(1)
		expect(notifications.emails).toHaveLength(1)
		expect(notifications.stores.pushSender.sent).toHaveLength(1)
		// The row was there already: an open inbox hears nothing new.
		expect(notifications.stores.realtime.published).toHaveLength(1)
		expect(again.deliveries.map(({ outcome }) => outcome)).toEqual([
			'skipped',
			'skipped',
		])
		expect(
			again.notifications.map(({ notification_id }) => notification_id),
		).toEqual([
			'notification-1',
		])
	})

	it('another fact of the same topic is a new row and new deliveries', async () => {
		const notifications = setup()

		await notifications.pipeline.process(stayRequest())
		await notifications.pipeline.process(
			stayRequest({
				identifier: 'cst_2',
			}),
		)

		expect(notifications.stores.inbox.records).toHaveLength(2)
		expect(notifications.emails).toHaveLength(2)
	})

	it('tries every delivery, throws the first failure, and a retry sends only what did not go', async () => {
		let failing = true
		const sent: string[] = []
		const transport: EmailTransport = {
			name: 'flaky',
			send: async (message) => {
				if (failing && message.to[0] === 'ana@acme.com') {
					throw Object.assign(new Error('throttled'), {
						name: 'Throttling',
					})
				}

				sent.push(message.to[0] as string)

				return {
					messageId: `id-${sent.length}`,
				}
			},
		}
		const notifications = setup({
			transport,
		})
		const request = stayRequest({
			recipients: {
				kind: 'organization',
				organization_id: 'org_1',
			},
		})

		const error = await notifications.pipeline
			.process(request)
			.catch((caught: unknown) => caught)

		expect(error).toBeInstanceOf(NotificationTransportError)
		expect(sent).toEqual([
			'bia@acme.com',
		])
		expect(
			notifications.stores.deliveries.deliveries.map(
				({ error_code, recipient, status }) => [
					recipient,
					status,
					error_code,
				],
			),
		).toEqual([
			[
				'usr_ana',
				'failed',
				'notifications.transport_failed',
			],
			[
				'usr_bia',
				'sent',
				null,
			],
		])

		failing = false
		await notifications.pipeline.process(request)

		expect(sent).toEqual([
			'bia@acme.com',
			'ana@acme.com',
		])
		expect(notifications.stores.deliveries.deliveries[0]).toMatchObject({
			attempts: 2,
			error_code: null,
			status: 'sent',
		})
		// Both inbox rows were recorded on the first run, once.
		expect(notifications.stores.inbox.records).toHaveLength(2)
	})

	it('fails a delivery another worker holds, so the record comes back later', async () => {
		const notifications = setup()

		await notifications.stores.deliveries.claim({
			channel: 'email',
			key: 'email:custody.stay_received:usr_ana:cst_1',
			lease_milliseconds: 60_000,
			now: new Date('2026-01-01T00:00:00.000Z'),
			recipient: 'usr_ana',
			topic: 'custody.stay_received',
			user_id: 'usr_ana',
			workspace_id: 'wsp_1',
		})

		await expect(notifications.pipeline.process(stayRequest())).rejects.toThrow(
			NotificationDeliveryBusyError,
		)
		expect(notifications.emails).toEqual([])
		expect(notifications.logger.error).toHaveBeenCalledWith(
			'notification failed',
			{
				channel: 'email',
				code: 'notifications.delivery_busy',
				key: 'email:custody.stay_received:usr_ana:cst_1',
				topic: 'custody.stay_received',
			},
		)
	})

	it('lets an error of the store through after the send, marking nothing as failed', async () => {
		const notifications = setup()
		const { deliveries } = notifications.stores
		const markFailed = vi.spyOn(deliveries, 'markFailed')

		vi.spyOn(deliveries, 'markSent').mockRejectedValue(new Error('db down'))

		await expect(notifications.pipeline.process(stayRequest())).rejects.toThrow(
			'db down',
		)
		expect(notifications.emails).toHaveLength(1)
		expect(markFailed).not.toHaveBeenCalled()
	})

	it('lets an error of the store through, as it is', async () => {
		const notifications = setup()

		vi.spyOn(notifications.stores.deliveries, 'claim').mockRejectedValue(
			new Error('db down'),
		)

		await expect(notifications.pipeline.process(stayRequest())).rejects.toThrow(
			'db down',
		)
	})
})

describe('NotificationPipeline — push', () => {
	it('sends a topic only to the apps that show it, and one of every app to all', async () => {
		const teamAlert = defineTopic({
			audience: 'console',
			category: 'finance',
			channels: {
				push: () => ({
					body: 'body',
					title: 'team',
				}),
			},
			id: 'billing.team_alert',
			payload: z.object({}),
			recipients: 'listed',
		})
		const memberAlert = defineTopic({
			audience: 'member',
			category: 'finance',
			channels: {
				push: () => ({
					body: 'body',
					title: 'member',
				}),
			},
			id: 'billing.member_alert',
			payload: z.object({}),
			recipients: 'listed',
		})
		const everyApp = defineTopic({
			category: 'chat',
			channels: {
				push: () => ({
					body: 'body',
					title: 'every',
				}),
			},
			id: 'chat.every_app',
			payload: z.object({}),
			recipients: 'listed',
		})
		const notifications = createNotificationsTestingModule({
			pushTopicAudiences: {
				management: 'console',
			},
			recipients: {
				users: [
					ana,
				],
			},
			topics: [
				teamAlert,
				memberAlert,
				everyApp,
			],
		})

		for (const audience of [
			'management',
			'member',
		]) {
			await notifications.stores.pushDevices.register({
				at: new Date(),
				audience,
				platform: 'apns',
				token: `${audience}-token`,
				user_id: ana.user_id,
			})
		}

		for (const topic of [
			teamAlert,
			memberAlert,
			everyApp,
		]) {
			await notifications.service.send(topic, {
				identifier: topic.id,
				payload: {},
				recipient_user_ids: [
					ana.user_id,
				],
			})
		}

		await notifications.flush()

		expect(
			notifications.stores.pushSender.sent.map(({ device, title }) => [
				title,
				device.audience,
			]),
		).toEqual(
			expect.arrayContaining([
				[
					'team',
					'management',
				],
				[
					'member',
					'member',
				],
				[
					'every',
					'management',
				],
				[
					'every',
					'member',
				],
			]),
		)
		expect(notifications.stores.pushSender.sent).toHaveLength(4)
	})

	it('marks a device whose token the provider refused and goes on with the others', async () => {
		const notifications = setup()
		const { pushDevices, pushSender } = notifications.stores

		await pushDevices.register({
			at: new Date(),
			audience: 'member',
			platform: 'apns',
			token: 'gone-token',
			user_id: ana.user_id,
		})
		await pushDevices.register({
			at: new Date(),
			audience: 'member',
			platform: 'fcm',
			token: 'live-token',
			user_id: ana.user_id,
		})
		pushSender.invalidTokens.add('gone-token')

		const processed = await notifications.pipeline.process(stayRequest())

		expect(processed.deliveries.map(({ outcome }) => outcome)).toEqual([
			'sent',
			'invalid_token',
			'sent',
		])
		expect(pushDevices.devices[0]?.invalidated_at).toEqual(
			new Date('2026-01-01T00:00:00.000Z'),
		)
		expect(pushSender.sent.map(({ device }) => device.token)).toEqual([
			'live-token',
		])
		expect(notifications.stores.deliveries.deliveries[1]).toMatchObject({
			error_code: 'invalid_token',
			status: 'failed',
		})
		expect(notifications.logger.info).toHaveBeenCalledWith(
			'push device invalidated',
			{
				platform: 'apns',
				push_device_id: 'push-device-1',
				reason: 'Unregistered',
				topic: 'custody.stay_received',
				user_id: 'usr_ana',
			},
		)

		// The invalid device is no longer active: a redelivery leaves it alone.
		await notifications.pipeline.process(stayRequest())

		expect(pushSender.sent).toHaveLength(1)
	})

	it('wraps a sender failure as notifications.transport_failed, retried', async () => {
		const notifications = setup()

		await notifications.stores.pushDevices.register({
			at: new Date(),
			audience: 'member',
			platform: 'apns',
			token: 'token',
			user_id: ana.user_id,
		})
		vi.spyOn(notifications.stores.pushSender, 'send').mockRejectedValue(
			new TypeError('socket hang up'),
		)

		await expect(
			notifications.pipeline.process(stayRequest()),
		).rejects.toMatchObject({
			cause: 'TypeError',
			channel: 'push',
			code: 'notifications.transport_failed',
			transport: 'memory',
		})
	})

	it('renders the push once per person, in the person’s locale, with the strict t', async () => {
		const translator = vi.fn(() => ((key: string) => `[${key}]`) as never)
		const notifications = setup({
			translator,
		})

		for (const token of [
			'a',
			'b',
		]) {
			await notifications.stores.pushDevices.register({
				at: new Date(),
				audience: 'member',
				platform: 'fcm',
				token,
				user_id: ana.user_id,
			})
		}

		await notifications.pipeline.process(
			stayRequest({
				payload: {
					conversation_id: 'cnv_1',
					sender_name: 'Bia',
				},
				topic: chatMessageReceived.id,
			}),
		)

		expect(translator).toHaveBeenCalledTimes(1)
		expect(translator).toHaveBeenCalledWith('pt-BR', {
			strict: true,
		})
		expect(
			notifications.stores.pushSender.sent.map(({ body }) => body),
		).toEqual([
			'[chat.message_received.body]',
			'[chat.message_received.body]',
		])
	})

	it.each([
		[
			'a translator that throws',
			{
				translator: () => {
					throw new RangeError('no messages')
				},
			},
			'RangeError',
		],
		[
			'a push builder that throws',
			{
				translator: () =>
					(() => {
						throw new SyntaxError('bad key')
					}) as never,
			},
			'SyntaxError',
		],
	])(
		'fails every device of the person with notifications.render_failed on %s',
		async (_label, overrides, cause) => {
			const notifications = setup(overrides)

			for (const token of [
				'a',
				'b',
			]) {
				await notifications.stores.pushDevices.register({
					at: new Date(),
					audience: 'member',
					platform: 'fcm',
					token,
					user_id: ana.user_id,
				})
			}

			const error = await notifications.pipeline
				.process(
					stayRequest({
						payload: {
							conversation_id: 'cnv_1',
							sender_name: 'Bia',
						},
						topic: chatMessageReceived.id,
					}),
				)
				.catch((caught: unknown) => caught)

			expect(error).toBeInstanceOf(NotificationRenderError)
			expect(error).toMatchObject({
				cause,
				channel: 'push',
				template: 'chat.message_received',
			})
			expect(
				notifications.stores.deliveries.deliveries.map(({ status }) => status),
			).toEqual([
				'failed',
				'failed',
			])
		},
	)

	it('refuses a push without a title or body as notifications.render_failed', async () => {
		const notifications = setup({
			translator: () => (() => 42) as never,
		})

		await notifications.stores.pushDevices.register({
			at: new Date(),
			audience: 'member',
			platform: 'fcm',
			token: 'a',
			user_id: ana.user_id,
		})

		await expect(
			notifications.pipeline.process(
				stayRequest({
					payload: {
						conversation_id: 'cnv_1',
						sender_name: 'Bia',
					},
					topic: chatMessageReceived.id,
				}),
			),
		).rejects.toMatchObject({
			cause: 'InvalidContent',
			code: 'notifications.render_failed',
		})
	})

	it('fails with notifications.i18n_missing without translations, and render_failed when they throw', async () => {
		const notifications = setup()
		const runtime = (
			notifications.pipeline as unknown as {
				_runtime: {
					i18n: () => unknown
				}
			}
		)._runtime

		await notifications.stores.pushDevices.register({
			at: new Date(),
			audience: 'member',
			platform: 'fcm',
			token: 'a',
			user_id: ana.user_id,
		})
		runtime.i18n = () => undefined

		const request = stayRequest({
			payload: {
				conversation_id: 'cnv_1',
				sender_name: 'Bia',
			},
			topic: chatMessageReceived.id,
		})

		await expect(notifications.pipeline.process(request)).rejects.toThrow(
			NotificationI18nMissingError,
		)

		runtime.i18n = () => {
			throw new TypeError('lookup')
		}

		await expect(notifications.pipeline.process(request)).rejects.toMatchObject(
			{
				cause: 'TypeError',
				code: 'notifications.render_failed',
			},
		)
	})

	it('sends nothing to a person without an active device', async () => {
		const notifications = setup()

		const processed = await notifications.pipeline.process(
			stayRequest({
				payload: {
					conversation_id: 'cnv_1',
					sender_name: 'Bia',
				},
				topic: chatMessageReceived.id,
			}),
		)

		expect(processed.deliveries).toEqual([])
	})
})

describe('NotificationPipeline — realtime and the request', () => {
	it('tells the open inbox of a realtime topic without the inbox on every run', async () => {
		const typing = defineTopic({
			category: 'chat',
			channels: {
				realtime: true,
			},
			id: 'chat.typing',
			payload: z.object({}),
		})
		const notifications = setup({
			topics: [
				typing,
			],
		})
		const request = stayRequest({
			payload: {},
			topic: typing.id,
		})

		await notifications.pipeline.process(request)
		await notifications.pipeline.process(request)

		expect(notifications.stores.realtime.publishedTo('/user/usr-ana')).toEqual([
			expect.objectContaining({
				event: expect.objectContaining({
					notification_id: null,
					topic: 'chat.typing',
				}),
			}),
			expect.objectContaining({
				event: expect.objectContaining({
					notification_id: null,
				}),
			}),
		])
	})

	it('refuses a topic this worker does not know, and a payload its schema refuses', async () => {
		const notifications = setup()

		await expect(
			notifications.pipeline.process(
				stayRequest({
					topic: 'custody.unknown',
				}),
			),
		).rejects.toThrow(NotificationTopicUnknownError)
		await expect(
			notifications.pipeline.process(
				stayRequest({
					payload: {
						gear_name: 1,
					},
				}),
			),
		).rejects.toMatchObject({
			code: 'notifications.payload_invalid',
			paths: [
				'custody_stay_id',
				'gear_name',
			],
		})
	})

	it('merges the headers and metadata gathered on send with the worker’s', async () => {
		const notifications = setup({
			headers: ({ to }) => ({
				'X-To': to.join(','),
			}),
			metadata: ({ to }) => ({
				to,
			}),
		})

		await notifications.pipeline.process({
			email_headers: {
				'X-Run': 'run-1',
				'X-To': 'stale',
			},
			identifier: 'otp_1',
			payload: {
				code: '482913',
			},
			recipients: {
				contacts: [
					{
						email: 'new@acme.com',
						locale: 'en',
						phone: '5511987650000',
					},
				],
				kind: 'people',
				user_ids: [],
			},
			topic: codeRequested.id,
			whatsapp_metadata: {
				run: 'run-1',
			},
			workspace_id: null,
		})

		expect(notifications.emails[0]?.headers).toEqual({
			'X-Run': 'run-1',
			'X-To': 'stale',
		})
		expect(notifications.whatsApp[0]?.metadata).toEqual({
			run: 'run-1',
			to: '5511987650000',
		})

		// On a shared name, what was gathered on send — the caller's context —
		// wins over the worker's.
		const shared = setup({
			metadata: () => ({
				run: 'worker',
			}),
		})

		await shared.pipeline.process({
			identifier: 'otp_1',
			payload: {
				code: '482913',
			},
			recipients: {
				contacts: [
					{
						email: null,
						locale: 'en',
						phone: '5511987650000',
					},
				],
				kind: 'people',
				user_ids: [],
			},
			topic: codeRequested.id,
			whatsapp_metadata: {
				run: 'run-1',
			},
			workspace_id: null,
		})

		expect(shared.whatsApp[0]?.metadata).toEqual({
			run: 'run-1',
		})
	})
})
