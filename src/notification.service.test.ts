import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { NotificationRequested } from '@/notification.event.js'
import {
	NotificationPayloadInvalidError,
	NotificationPublisherMissingError,
	NotificationRecipientsInvalidError,
	NotificationTopicUnknownError,
} from '@/notifications.errors.js'
import {
	ana,
	chatMessageReceived,
	codeRequested,
	fixtureDirectory,
	fixtureTopicList,
	stayOverdue,
	stayReceived,
	stayReceivedEmail,
} from '@/notifications.fixture.js'
import type { NotificationsLogger } from '@/notifications.runtime.js'
import {
	createNotificationsTestingModule,
	type NotificationsTestingOptions,
} from '@/testing.js'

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
		topics: [
			...fixtureTopicList,
			stayOverdue,
		],
		...overrides,
	})

	return {
		...notifications,
		logger,
	}
}

describe('NotificationService.send', () => {
	it('publishes the topic, the identifier, the original payload and the recipients — and returns nothing', () => {
		const notifications = setup()

		const returned = notifications.service.send(stayReceived, {
			identifier: 'cst_1',
			payload: stayPayload,
			recipient_user_ids: [
				ana.user_id,
			],
			workspace_id: 'wsp_1',
		})

		expect(returned).toBeUndefined()
		expect(notifications.queued).toEqual([
			{
				actor_user_id: null,
				identifier: 'cst_1',
				organization_id: null,
				payload: stayPayload,
				recipients: {
					contacts: [],
					kind: 'people',
					user_ids: [
						'usr_ana',
					],
				},
				topic: 'custody.stay_received',
				workspace_id: 'wsp_1',
			},
		])
		expect(NotificationRequested.schema.parse(notifications.queued[0])).toEqual(
			notifications.queued[0],
		)
		expect(notifications.logger.info).toHaveBeenCalledWith(
			'notification queued',
			{
				recipients: 'people',
				topic: 'custody.stay_received',
				workspace_id: 'wsp_1',
			},
		)
	})

	it('sends a team topic to the organization’s team when the send names no workspace', () => {
		const notifications = setup()

		notifications.service.send(stayOverdue, {
			identifier: 'cst_1',
			organization_id: 'org_1',
			payload: stayPayload,
		})

		expect(notifications.queued[0]).toMatchObject({
			organization_id: 'org_1',
			recipients: {
				kind: 'organization',
				organization_id: 'org_1',
			},
			workspace_id: null,
		})
	})

	it('sends a team topic to the workspace’s team when the send names one', () => {
		const notifications = setup()

		notifications.service.send(stayOverdue, {
			identifier: 'cst_1',
			organization_id: 'org_1',
			payload: stayPayload,
			workspace_id: 'wsp_1',
		})

		expect(notifications.queued[0]).toMatchObject({
			organization_id: 'org_1',
			recipients: {
				kind: 'workspace',
				workspace_id: 'wsp_1',
			},
			workspace_id: 'wsp_1',
		})
	})

	it('refuses a team topic without an organization or a workspace, and people listed to it', () => {
		const notifications = setup()
		const reason = (input: Record<string, unknown>) => {
			try {
				notifications.service.send(stayOverdue, {
					identifier: 'cst_1',
					payload: stayPayload,
					...input,
				} as never)
			} catch (error) {
				expect(error).toBeInstanceOf(NotificationRecipientsInvalidError)

				return (error as NotificationRecipientsInvalidError).reason
			}

			return undefined
		}

		expect(reason({})).toBe('team_scope')
		expect(
			reason({
				organization_id: 'org_1',
				recipient_user_ids: [
					'usr_ana',
				],
			}),
		).toBe('listed_only')
		expect(
			reason({
				organization_id: 'org_1',
				recipients_input: {
					event_id: 'evt_1',
				},
			}),
		).toBe('group_only')
		expect(notifications.queued).toEqual([])
	})

	it('carries the organization and the actor the send names', () => {
		const notifications = setup()

		notifications.service.send(stayReceived, {
			actor_user_id: 'usr_bia',
			identifier: 'cst_1',
			organization_id: 'org_1',
			payload: stayPayload,
			recipient_user_ids: [
				ana.user_id,
			],
		})
		notifications.service.send(stayOverdue, {
			identifier: 'cst_2',
			organization_id: 'org_1',
			payload: stayPayload,
		})

		expect(
			notifications.queued.map((request) => [
				request.organization_id,
				request.actor_user_id,
			]),
		).toEqual([
			[
				'org_1',
				'usr_bia',
			],
			[
				'org_1',
				null,
			],
		])
		expect(notifications.logger.info).toHaveBeenCalledWith(
			'notification queued',
			expect.objectContaining({
				organization_id: 'org_1',
			}),
		)
	})

	it('refuses a blank organization, workspace or actor, naming the field', () => {
		const notifications = setup()
		const failure = (input: Record<string, unknown>) => {
			try {
				notifications.service.send(stayReceived, {
					identifier: 'cst_1',
					payload: stayPayload,
					recipient_user_ids: [
						'usr_ana',
					],
					...input,
				})
			} catch (error) {
				return error
			}

			return undefined
		}

		for (const [input, path] of [
			[
				{
					workspace_id: ' ',
				},
				'workspace_id',
			],
			[
				{
					organization_id: ' ',
				},
				'organization_id',
			],
			[
				{
					actor_user_id: '',
				},
				'actor_user_id',
			],
		] as const) {
			const error = failure(input)

			expect(error).toBeInstanceOf(NotificationPayloadInvalidError)
			expect((error as NotificationPayloadInvalidError).paths).toEqual([
				path,
			])
		}

		expect(notifications.queued).toEqual([])
	})

	it('delivers what it published once the worker runs', async () => {
		const notifications = setup()

		notifications.service.send(stayOverdue, {
			identifier: 'cst_1',
			payload: stayPayload,
			workspace_id: 'wsp_1',
		})
		await notifications.flush()

		expect(notifications.queued).toEqual([])
		expect(
			notifications.stores.inbox.records.map(({ user_id }) => user_id),
		).toEqual([
			'usr_bia',
			'usr_carl',
		])
	})

	it('publishes the original payload: a transform runs once, in the worker', async () => {
		const amount = defineTopic({
			category: 'billing',
			channels: {
				inApp: true,
			},
			id: 'billing.amount_due',
			payload: z.object({
				amount: z.string().transform(Number),
			}),
			recipients: 'listed',
		})
		const notifications = setup({
			topics: [
				amount,
			],
		})

		notifications.service.send(amount, {
			identifier: 'inv_1',
			payload: {
				amount: '41',
			},
			recipient_user_ids: [
				ana.user_id,
			],
		})

		expect(notifications.queued[0]?.payload).toEqual({
			amount: '41',
		})
		await notifications.flush()
		// The inbox keeps the payload as sent, never reread.
		expect(notifications.stores.inbox.records[0]?.payload).toEqual({
			amount: '41',
		})
	})

	it('refuses a topic forRoot did not register, or another object under its id', () => {
		const notifications = setup({
			topics: [
				stayReceived,
			],
		})
		const impostor = defineTopic({
			category: 'custody',
			channels: {
				inApp: true,
			},
			id: 'custody.stay_received',
			payload: z.object({}),
			recipients: 'listed',
		})

		for (const topic of [
			chatMessageReceived,
			impostor,
		]) {
			expect(() =>
				notifications.service.send(topic, {
					identifier: 'x',
					payload: {
						conversation_id: 'c',
						sender_name: 's',
					},
					recipient_user_ids: [
						ana.user_id,
					],
				}),
			).toThrow(NotificationTopicUnknownError)
		}

		expect(notifications.queued).toEqual([])
	})

	it('refuses a payload the topic rejects, naming the paths only', () => {
		const notifications = setup()
		let thrown: unknown

		try {
			notifications.service.send(stayReceived, {
				identifier: 'cst_1',
				payload: {
					custody_stay_id: 'cst_1',
					gear_name: 7 as unknown as string,
				},
				recipient_user_ids: [
					ana.user_id,
				],
			})
		} catch (error) {
			thrown = error
		}

		expect(thrown).toBeInstanceOf(NotificationPayloadInvalidError)
		expect(thrown).toMatchObject({
			paths: [
				'gear_name',
			],
			topic: 'custody.stay_received',
		})
		expect(notifications.queued).toEqual([])
	})

	it('refuses a payload a channel template rejects, naming the channel', () => {
		const strict = defineTopic({
			category: 'custody',
			channels: {
				email: {
					template: stayReceivedEmail,
				},
			},
			id: 'custody.stay_loose',
			payload: z.object({
				gear_name: z.string(),
			}),
			recipients: 'listed',
		})
		const notifications = setup({
			topics: [
				strict,
			],
		})

		expect(() =>
			notifications.service.send(strict, {
				identifier: 'cst_1',
				payload: {
					gear_name: 'Bike',
				},
				recipient_user_ids: [
					ana.user_id,
				],
			}),
		).toThrow(
			expect.objectContaining({
				code: 'notifications.payload_invalid',
				paths: [
					'email.custody_stay_id',
				],
			}),
		)
	})

	it('checks every channel template: a code the e-mail refuses fails the call', () => {
		const notifications = setup()

		expect(() =>
			notifications.service.send(codeRequested, {
				identifier: 'otp_1',
				payload: {
					code: '1',
				},
				recipient_contacts: [
					{
						email: 'new@acme.com',
						locale: 'en',
					},
				],
			}),
		).toThrow(
			expect.objectContaining({
				paths: [
					'email.code',
				],
			}),
		)
	})

	it.each([
		undefined,
		'',
		'a'.repeat(513),
	])('refuses the identifier %j', (identifier) => {
		const notifications = setup()

		expect(() =>
			notifications.service.send(stayReceived, {
				identifier: identifier as string,
				payload: stayPayload,
				recipient_user_ids: [
					ana.user_id,
				],
			}),
		).toThrow(
			expect.objectContaining({
				paths: [
					'identifier',
				],
			}),
		)
	})

	it.each([
		'',
		' ',
		42,
	])('refuses the workspace %j', (workspaceId) => {
		const notifications = setup()

		expect(() =>
			notifications.service.send(stayReceived, {
				identifier: 'cst_1',
				payload: stayPayload,
				recipient_user_ids: [
					ana.user_id,
				],
				workspace_id: workspaceId as string,
			}),
		).toThrow(
			expect.objectContaining({
				paths: [
					'workspace_id',
				],
			}),
		)
	})

	it('refuses a listed topic that lists nobody, and a group’s input given to it', () => {
		const notifications = setup()
		const reason = (input: Record<string, unknown>) => {
			try {
				notifications.service.send(stayReceived, {
					identifier: 'cst_1',
					payload: stayPayload,
					...input,
				} as never)
			} catch (error) {
				expect(error).toBeInstanceOf(NotificationRecipientsInvalidError)

				return (error as NotificationRecipientsInvalidError).reason
			}

			return undefined
		}

		expect(reason({})).toBe('empty')
		expect(
			reason({
				recipient_contacts: [],
				recipient_user_ids: [],
			}),
		).toBe('empty')
		expect(
			reason({
				recipient_user_ids: [
					' ',
				],
			}),
		).toBe('user_id')
		expect(
			reason({
				recipient_user_ids: [
					'usr_ana',
				],
				recipients_input: {
					event_id: 'evt_1',
				},
			}),
		).toBe('group_only')
		expect(notifications.queued).toEqual([])
	})

	it('types each form: a listed topic needs its people, a team topic its scope', () => {
		const notifications = setup()
		// Each line below is a compile error the typecheck proves; at run time
		// `send` refuses it the same.
		const attempts = [
			() =>
				// @ts-expect-error a listed topic takes recipient_user_ids or recipient_contacts
				notifications.service.send(stayReceived, {
					identifier: 'cst_1',
					payload: stayPayload,
				}),
			() =>
				// @ts-expect-error a team topic takes organization_id or workspace_id
				notifications.service.send(stayOverdue, {
					identifier: 'cst_1',
					payload: stayPayload,
				}),
			() =>
				notifications.service.send(stayOverdue, {
					identifier: 'cst_1',
					organization_id: 'org_1',
					payload: stayPayload,
					// @ts-expect-error a team topic lists nobody
					recipient_user_ids: [
						'usr_ana',
					],
				}),
		]

		for (const attempt of attempts) {
			expect(attempt).toThrow(NotificationRecipientsInvalidError)
		}
	})

	it('throws notifications.publisher_missing in a process without a publisher', () => {
		const notifications = setup()
		const runtime = (
			notifications.service as unknown as {
				_runtime: {
					publish?: unknown
				}
			}
		)._runtime

		runtime.publish = undefined

		expect(() =>
			notifications.service.send(stayReceived, {
				identifier: 'cst_1',
				payload: stayPayload,
				recipient_user_ids: [
					ana.user_id,
				],
			}),
		).toThrow(NotificationPublisherMissingError)
	})
})

describe('NotificationService.send — the contributors, in the caller’s context', () => {
	it('carries the e-mail headers and the WhatsApp metadata on the event', () => {
		const headers = vi.fn(() => ({
			'X-Run': 'run-1',
		}))
		const metadata = vi.fn(() => ({
			run: 'run-1',
		}))
		const notifications = setup({
			headers,
			metadata,
		})

		notifications.service.send(codeRequested, {
			identifier: 'otp_1',
			payload: {
				code: '482913',
			},
			recipient_contacts: [
				{
					email: 'new@acme.com',
					locale: 'pt-BR',
				},
				{
					locale: 'en',
					phone: '+55 11 98765-0000',
				},
			],
		})

		expect(headers).toHaveBeenCalledWith({
			bcc: [],
			cc: [],
			locale: 'pt-BR',
			properties: {
				code: '482913',
			},
			template: 'iam.code',
			to: [
				'new@acme.com',
			],
		})
		expect(metadata).toHaveBeenCalledWith({
			locale: 'en',
			properties: {
				code: '482913',
			},
			template: 'iam.code',
			to: '5511987650000',
		})
		expect(notifications.queued[0]).toMatchObject({
			email_headers: {
				'X-Run': 'run-1',
			},
			whatsapp_metadata: {
				run: 'run-1',
			},
		})
	})

	it('calls no contributor for a channel the topic lacks, and carries nothing empty', () => {
		const headers = vi.fn(() => ({}))
		const metadata = vi.fn(() => ({}))
		const notifications = setup({
			headers,
			metadata,
		})

		notifications.service.send(stayReceived, {
			identifier: 'cst_1',
			payload: stayPayload,
			recipient_user_ids: [
				'usr_ana',
			],
		})

		expect(headers).toHaveBeenCalledWith(
			expect.objectContaining({
				locale: '',
				to: [],
			}),
		)
		expect(metadata).not.toHaveBeenCalled()
		expect(notifications.queued[0]).not.toHaveProperty('email_headers')
		expect(notifications.queued[0]).not.toHaveProperty('whatsapp_metadata')
	})

	it('refuses a contributor value that is not a string, naming the key', () => {
		const notifications = setup({
			metadata: () =>
				({
					'bad key!': 1,
				}) as never,
		})

		expect(() =>
			notifications.service.send(codeRequested, {
				identifier: 'otp_1',
				payload: {
					code: '482913',
				},
				recipient_contacts: [
					{
						locale: 'en',
						phone: '5511987650000',
					},
				],
			}),
		).toThrow(
			expect.objectContaining({
				paths: [
					'whatsapp_metadata.*',
				],
			}),
		)
	})
})

describe('NotificationService.send — a topic sending to a recipient group', () => {
	class ParticipantsResolver {
		resolve(): string[] {
			return []
		}
	}

	const participants = defineNotificationRecipients({
		id: 'event.participants',
		input: z.object({
			event_id: z.string(),
		}),
		resolve: ParticipantsResolver,
	})
	const eventChanged = defineTopic({
		category: 'event',
		channels: {
			inApp: true,
		},
		id: 'event.changed',
		payload: z.object({}),
		recipients: participants,
	})

	function groupSetup() {
		return setup({
			recipientGroups: [
				{
					group: participants,
					resolver: new ParticipantsResolver(),
				},
			],
			topics: [
				eventChanged,
			],
		})
	}

	it('publishes the group and its input, with the scope the send names', () => {
		const notifications = groupSetup()

		notifications.service.send(eventChanged, {
			identifier: 'evt_1',
			organization_id: 'org_1',
			payload: {},
			recipients_input: {
				event_id: 'evt_1',
			},
		})

		expect(notifications.queued[0]).toMatchObject({
			organization_id: 'org_1',
			recipients: {
				group: 'event.participants',
				input: {
					event_id: 'evt_1',
				},
				kind: 'group',
			},
			workspace_id: null,
		})
		expect(NotificationRequested.schema.parse(notifications.queued[0])).toEqual(
			notifications.queued[0],
		)
	})

	it('types the group’s input: required, of its schema, and nothing listed beside it', () => {
		const notifications = groupSetup()
		const attempts = [
			() =>
				// @ts-expect-error a group's topic takes its recipients_input
				notifications.service.send(eventChanged, {
					identifier: 'evt_1',
					payload: {},
				}),
			() =>
				notifications.service.send(eventChanged, {
					identifier: 'evt_1',
					payload: {},
					recipients_input: {
						// @ts-expect-error the group's schema names event_id
						event: 'evt_1',
					},
				}),
			() =>
				notifications.service.send(eventChanged, {
					identifier: 'evt_1',
					payload: {},
					// @ts-expect-error a group's topic lists nobody
					recipient_user_ids: [
						'usr_ana',
					],
					recipients_input: {
						event_id: 'evt_1',
					},
				}),
		]

		expect(attempts[0]).toThrow(
			expect.objectContaining({
				reason: 'recipients_input',
			}),
		)
		expect(attempts[1]).toThrow(
			expect.objectContaining({
				paths: [
					'recipients_input.event_id',
				],
			}),
		)
		expect(attempts[2]).toThrow(
			expect.objectContaining({
				reason: 'listed_only',
			}),
		)
		expect(notifications.queued).toEqual([])
	})

	it('fails on creation when the group has no resolver', () => {
		expect(() =>
			setup({
				topics: [
					eventChanged,
				],
			}),
		).toThrow(/recipient group 'event.participants'.*has no resolver/)
	})
})
