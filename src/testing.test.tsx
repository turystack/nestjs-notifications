import { Test } from '@nestjs/testing'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { NotificationService } from '@/notification.service.js'
import { NotificationTopicUnknownError } from '@/notifications.errors.js'
import {
	fixtureDirectory,
	fixtureTopicList,
	stayReceived,
} from '@/notifications.fixture.js'
import { fixtureTranslator, inviteEmail } from '@/templates.fixture.js'
import { createNotificationsTestingModule, keyTranslator } from '@/testing.js'

import { MemoryNotificationInboxStore } from '@/inbox/memory.inbox.store.js'
import { MemoryNotificationRecipients } from '@/recipients/memory.recipients.js'
import { defineNotificationRecipients } from '@/recipients/recipients.define.js'
import { defineTopic } from '@/topic/topic.define.js'

const properties = {
	inviterName: 'Ana',
	orgName: 'Acme',
	url: 'https://app.acme.com/invite/1',
}

const inviteTopic = defineTopic({
	category: 'iam',
	channels: {
		email: {
			template: inviteEmail,
		},
	},
	id: 'iam.invited',
	payload: z.object({
		inviterName: z.string(),
		orgName: z.string(),
		url: z.string(),
	}),
	recipients: 'listed',
})

describe('createNotificationsTestingModule', () => {
	it('wires NotificationService into a Nest testing module, keys and params by default', async () => {
		const email = createNotificationsTestingModule({
			topics: [
				inviteTopic,
			],
		})
		const app = await Test.createTestingModule({
			imports: [
				email.module,
			],
		}).compile()

		app.get(NotificationService).send(inviteTopic, {
			identifier: 'fact-1',
			payload: properties,
			recipient_contacts: [
				{
					email: 'bia@acme.com',
					locale: 'en',
				},
			],
		})

		expect(email.queued).toHaveLength(1)

		await email.flush()

		expect(email.emails[0]).toMatchObject({
			locale: 'en',
			subject: 'iam.emails.invite.subject {"orgName":"Acme"}',
			template: 'iam.invite',
		})
	})

	it('accepts any locale when none are listed, and falls back to en', async () => {
		const email = createNotificationsTestingModule({
			templates: [
				inviteEmail,
			],
			topics: [
				inviteTopic,
			],
		})

		await email.channels.send(inviteEmail, properties, {
			identifier: 'fact-1',
			locale: 'de',
			to: 'bia@acme.com',
		})

		expect(email.emails[0]?.locale).toBe('de')
	})

	it('falls back to the given fallback for an unlisted locale', async () => {
		const email = createNotificationsTestingModule({
			fallback: 'pt-BR',
			locales: [
				'en',
				'pt-BR',
			],
			templates: [
				inviteEmail,
			],
			topics: [
				inviteTopic,
			],
		})

		await email.channels.send(inviteEmail, properties, {
			identifier: 'fact-1',
			locale: 'fr',
			to: 'bia@acme.com',
		})

		expect(email.emails[0]?.locale).toBe('pt-BR')
	})

	it('stands a recipient group’s resolver in for its domain’s provider, and refuses a group left out', async () => {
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

		expect(() =>
			createNotificationsTestingModule({
				topics: [
					eventChanged,
				],
			}),
		).toThrow(/recipient group 'event.participants'/)

		const notifications = createNotificationsTestingModule({
			recipientGroups: [
				{
					group: participants,
					resolver: {
						resolve: () => [
							'usr_ana',
						],
					},
				},
			],
			recipients: fixtureDirectory,
			topics: [
				eventChanged,
			],
		})

		notifications.service.send(eventChanged, {
			identifier: 'evt_1',
			payload: {},
			recipients_input: {
				event_id: 'evt_1',
			},
		})
		await notifications.flush()

		expect(
			notifications.stores.inbox.records.map(({ user_id }) => user_id),
		).toEqual([
			'usr_ana',
		])
	})

	it('reset forgets queued and every local outbox', async () => {
		const email = createNotificationsTestingModule({
			templates: [
				inviteEmail,
			],
			topics: [
				inviteTopic,
			],
		})

		await email.channels.send(inviteEmail, properties, {
			identifier: 'fact-1',
			locale: 'en',
			to: 'bia@acme.com',
		})
		email.service.send(inviteTopic, {
			identifier: 'fact-1',
			payload: properties,
			recipient_contacts: [
				{
					email: 'bia@acme.com',
					locale: 'en',
				},
			],
		})
		email.reset()

		expect(email.emails).toHaveLength(0)
		expect(email.queued).toHaveLength(0)
	})
})

describe('translator', () => {
	it('renders with the t it returns for the resolved locale, sync or async', async () => {
		for (const translator of [
			fixtureTranslator,
			async (locale: string) => fixtureTranslator(locale),
		]) {
			const email = createNotificationsTestingModule({
				locales: [
					'en',
					'pt-BR',
				],
				templates: [
					inviteEmail,
				],
				topics: [
					inviteTopic,
				],
				translator,
			})

			email.service.send(inviteTopic, {
				identifier: 'fact-1',
				payload: properties,
				recipient_contacts: [
					{
						email: 'bia@acme.com',
						locale: 'pt-PT',
					},
				],
			})
			await email.flush()

			expect(email.emails[0]).toMatchObject({
				locale: 'pt-BR',
				subject: 'Convite para Acme',
			})
		}
	})
})

describe('locale resolution matches I18nService.resolve', () => {
	const email = () =>
		createNotificationsTestingModule({
			locales: [
				'en',
				'pt-br',
			],
			templates: [
				inviteEmail,
			],
			topics: [
				inviteTopic,
			],
		})

	it.each([
		[
			'pt-BR',
			'pt-br',
		],
		[
			'pt_BR',
			'pt-br',
		],
		[
			'pt-PT',
			'pt-br',
		],
		[
			'pt-PT,en;q=0.5',
			'pt-br',
		],
		[
			'en;q=0.5, pt',
			'pt-br',
		],
		[
			'en-GB',
			'en',
		],
		[
			'fr',
			'en',
		],
		[
			'pt;q=0',
			'en',
		],
	])('%j renders in %s', async (locale, expected) => {
		const testing = email()

		testing.service.send(inviteTopic, {
			identifier: 'fact-1',
			payload: properties,
			recipient_contacts: [
				{
					email: 'bia@acme.com',
					locale,
				},
			],
		})
		await testing.flush()

		expect(testing.emails[0]?.locale).toBe(expected)
	})
})

describe('keyTranslator', () => {
	it('answers with the key, then the params sorted by name', () => {
		const t = keyTranslator() as unknown as (
			key: string,
			values?: Record<string, unknown>,
		) => string

		expect(t('iam.invite.cta')).toBe('iam.invite.cta')
		expect(t('iam.invite.cta', {})).toBe('iam.invite.cta')
		expect(
			// built out of order on purpose: the output sorts them
			t(
				'iam.invite.subject',
				Object.fromEntries([
					[
						'orgName',
						'Acme',
					],
					[
						'count',
						2,
					],
				]),
			),
		).toBe('iam.invite.subject {"count":2,"orgName":"Acme"}')
		expect(
			t('iam.welcome.since', {
				joined: new Date('2026-10-24T00:00:00Z'),
			}),
		).toBe('iam.welcome.since {"joined":"2026-10-24T00:00:00.000Z"}')
	})

	it('has every key, and raw returns it', () => {
		const t = keyTranslator()

		expect(t.has('iam.emails.invite.cta')).toBe(true)
		expect(t.raw('iam.emails.invite.cta')).toBe('iam.emails.invite.cta')
		expect(
			t.markup('iam.emails.invite.subject', {
				orgName: 'Acme',
			}),
		).toBe('iam.emails.invite.subject {"orgName":"Acme"}')
	})
})

describe('the local outboxes and stores of every channel', () => {
	it('runs a topic through recipients, inbox and deliveries, and reset forgets them all', async () => {
		const notifications = createNotificationsTestingModule({
			recipients: fixtureDirectory,
			topics: fixtureTopicList,
		})

		await notifications.stores.pushDevices.register({
			at: new Date(),
			audience: 'member',
			platform: 'fcm',
			token: 'token',
			user_id: 'usr_ana',
		})
		notifications.service.send(stayReceived, {
			identifier: 'cst_1',
			payload: {
				custody_stay_id: 'cst_1',
				gear_name: 'Bike',
			},
			recipient_user_ids: [
				'usr_ana',
			],
		})

		const [processed] = await notifications.flush()

		expect(processed?.notifications).toHaveLength(1)
		expect(notifications.stores.inbox.records[0]?.created_at).toEqual(
			new Date('2026-01-01T00:00:00.000Z'),
		)
		expect(notifications.stores.pushSender.sent).toHaveLength(1)
		expect(notifications.stores.realtime.published).toHaveLength(1)

		await notifications.stores.preferences.save({
			choices: [
				{
					audience: 'member',
					category: 'custody',
					channel: 'push',
					enabled: false,
				},
			],
			user_id: 'usr_ana',
		})
		notifications.reset()

		expect(notifications.emails).toEqual([])
		expect(notifications.stores.inbox.records).toEqual([])
		expect(notifications.stores.deliveries.deliveries).toEqual([])
		expect(notifications.stores.pushDevices.devices).toEqual([])
		expect(notifications.stores.pushSender.sent).toEqual([])
		expect(notifications.stores.realtime.published).toEqual([])
		expect(
			await notifications.stores.preferences.findByUser({
				user_id: 'usr_ana',
			}),
		).toEqual([])
	})

	it('runs on a store, a recipients port and a clock the test hands in', async () => {
		const inbox = new MemoryNotificationInboxStore()
		const recipients = new MemoryNotificationRecipients({
			users: [
				{
					email: null,
					locale: 'en',
					phone: null,
					user_id: 'usr_1',
				},
			],
		})
		const notifications = createNotificationsTestingModule({
			clock: () => new Date('2030-05-05T00:00:00.000Z'),
			recipients,
			stores: {
				inbox,
			},
			topics: [
				stayReceived,
			],
		})

		notifications.service.send(stayReceived, {
			identifier: 'cst_1',
			payload: {
				custody_stay_id: 'cst_1',
				gear_name: 'Bike',
			},
			recipient_user_ids: [
				'usr_1',
			],
		})
		await notifications.flush()

		expect(notifications.recipients).toBe(recipients)
		expect(inbox.records[0]?.created_at).toEqual(
			new Date('2030-05-05T00:00:00.000Z'),
		)
		expect(notifications.stores.inbox.records).toEqual([])
	})

	it('keeps a failed notification, and what follows, in queued', async () => {
		const notifications = createNotificationsTestingModule({
			topics: [
				stayReceived,
			],
		})

		notifications.queued.push({
			identifier: 'x',
			payload: {},
			recipients: {
				contacts: [],
				kind: 'people',
				user_ids: [],
			},
			topic: 'custody.unknown',
			workspace_id: null,
		})

		await expect(notifications.flush()).rejects.toThrow(
			NotificationTopicUnknownError,
		)
		expect(notifications.queued).toHaveLength(1)
	})
})
