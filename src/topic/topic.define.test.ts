import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { resetNotificationsArchitecture } from '@/architecture.js'
import { notificationsArchitectureRegistry } from '@/architecture.registry.js'
import { codeWhatsApp, inviteEmail } from '@/templates.fixture.js'

import { defineNotificationRecipients } from '@/recipients/recipients.define.js'
import {
	defineTopic,
	type TopicChannels,
	topicChannelNames,
} from '@/topic/topic.define.js'

const payload = z.object({
	stay_id: z.string(),
})

afterEach(() => {
	resetNotificationsArchitecture()
})

describe('defineTopic', () => {
	it('freezes the topic with its defaults: every app, not mandatory', () => {
		const topic = defineTopic({
			category: 'custody',
			channels: {
				inApp: true,
			},
			id: 'custody.stay_received',
			payload,
			recipients: 'listed',
		})

		expect(topic).toMatchObject({
			audience: null,
			category: 'custody',
			id: 'custody.stay_received',
			kind: 'topic',
			mandatory: false,
			notifyActor: true,
			payload,
			recipients: 'listed',
		})
		expect(Object.isFrozen(topic)).toBe(true)
		expect(Object.isFrozen(topic.channels)).toBe(true)
	})

	it('records the topic for the architecture document, without its payload or push', () => {
		defineTopic({
			audience: 'member',
			category: 'iam',
			channels: {
				email: {
					template: inviteEmail,
				},
				push: () => ({
					body: 'b',
					title: 't',
				}),
				whatsapp: {
					template: codeWhatsApp,
				},
			},
			id: 'iam.invited',
			mandatory: true,
			payload,
			recipients: 'listed',
		})

		expect(
			notificationsArchitectureRegistry().topics.get('iam.invited'),
		).toEqual({
			audience: 'member',
			category: 'iam',
			channels: [
				'email',
				'whatsapp',
				'push',
			],
			delivery: 'queued',
			id: 'iam.invited',
			mandatory: true,
			permission: null,
			recipients: 'listed',
			templates: {
				email: 'iam.invite',
				whatsapp: 'iam.code',
			},
		})
	})

	it.each([
		'Custody.stay',
		'custody',
		'custody stay',
	])('refuses the id %j', (id) => {
		expect(() =>
			defineTopic({
				category: 'custody',
				channels: {
					inApp: true,
				},
				id,
				payload,
				recipients: 'listed',
			}),
		).toThrow(/\[defineTopic\] id/)
	})

	it.each([
		'',
		'Custody',
		'custody.stays',
	])('refuses the category %j', (category) => {
		expect(() =>
			defineTopic({
				category,
				channels: {
					inApp: true,
				},
				id: 'custody.stay_received',
				payload,
				recipients: 'listed',
			}),
		).toThrow(/category/)
	})

	it('refuses a payload that is not a zod schema', () => {
		expect(() =>
			defineTopic({
				category: 'custody',
				channels: {
					inApp: true,
				},
				id: 'custody.stay_received',
				payload: {} as never,
				recipients: 'listed',
			}),
		).toThrow(/payload must be a zod schema/)
	})

	it.each<
		[
			string,
			unknown,
			RegExp,
		]
	>([
		[
			'no channels',
			undefined,
			/needs channels/,
		],
		[
			'no channel set',
			{
				inApp: false,
			},
			/declares no channel/,
		],
		[
			'an e-mail that is no e-mail template',
			{
				email: {
					template: codeWhatsApp,
				},
			},
			/email\.template must be declared with defineEmail/,
		],
		[
			'a WhatsApp that is no WhatsApp template',
			{
				whatsapp: {
					template: inviteEmail,
				},
			},
			/whatsapp\.template must be declared with defineWhatsApp/,
		],
		[
			'a push that is no function',
			{
				push: {
					title: 't',
				},
			},
			/push must be/,
		],
	])('refuses %s', (_label, channels, message) => {
		expect(() =>
			defineTopic({
				category: 'custody',
				channels: channels as never,
				id: 'custody.stay_received',
				payload,
				recipients: 'listed',
			}),
		).toThrow(message)
	})
})

describe('defineTopic — recipients', () => {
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

	it('keeps a group and notifyActor, and records the group’s id for the document', () => {
		const topic = defineTopic({
			category: 'event',
			channels: {
				inApp: true,
			},
			id: 'event.changed',
			notifyActor: false,
			payload,
			recipients: participants,
		})

		expect(topic.recipients).toBe(participants)
		expect(topic.notifyActor).toBe(false)
		expect(
			notificationsArchitectureRegistry().topics.get('event.changed'),
		).toMatchObject({
			recipients: 'event.participants',
		})
	})

	it('records a realtime-only topic without recipients', () => {
		const topic = defineTopic({
			category: 'chat',
			channels: {
				realtime: true,
			},
			id: 'chat.typing',
			payload,
		})

		expect(topic.recipients).toBeNull()
		expect(
			notificationsArchitectureRegistry().topics.get('chat.typing'),
		).toMatchObject({
			delivery: 'realtime-only',
			recipients: null,
		})
	})

	it.each([
		[
			'no recipients',
			undefined,
		],
		[
			'an unknown form',
			'everyone',
		],
		[
			'a group not declared with defineNotificationRecipients',
			{
				id: 'event.participants',
			},
		],
	])('refuses a queued topic with %s', (_label, recipients) => {
		expect(() =>
			defineTopic({
				category: 'event',
				channels: {
					inApp: true,
				},
				id: 'event.changed',
				payload,
				recipients: recipients as never,
			}),
		).toThrow(/recipients must be 'team', 'listed' or a group/)
	})

	it('keeps the permission a team topic asks for, and records it for the document', () => {
		const topic = defineTopic({
			category: 'finance',
			channels: {
				inApp: true,
			},
			id: 'billing.payout_failed',
			payload,
			permission: 'console:payout.read',
			recipients: 'team',
		})

		expect(topic.permission).toBe('console:payout.read')
		expect(
			notificationsArchitectureRegistry().topics.get('billing.payout_failed'),
		).toMatchObject({
			permission: 'console:payout.read',
			recipients: 'team',
		})
	})

	it('refuses a permission on a topic that is not the team’s, or that is no key', () => {
		const definition = {
			category: 'finance',
			channels: {
				inApp: true,
			},
			id: 'billing.payout_failed',
			payload,
		} as const

		expect(() =>
			defineTopic({
				...definition,
				// @ts-expect-error a listed topic names its people one by one
				permission: 'console:payout.read',
				recipients: 'listed',
			}),
		).toThrow(/only for a topic whose recipients are 'team'/)
		expect(() =>
			defineTopic({
				...definition,
				channels: {
					realtime: true,
				},
				permission: 'console:payout.read' as never,
			}),
		).toThrow(/only for a topic whose recipients are 'team'/)

		for (const permission of [
			'payout.read',
			'console: payout.read',
			'',
		]) {
			expect(() =>
				defineTopic({
					...definition,
					permission,
					recipients: 'team',
				}),
			).toThrow(/must be a permission key/)
		}
	})

	it('refuses recipients on a realtime-only topic', () => {
		expect(() =>
			defineTopic({
				category: 'chat',
				channels: {
					realtime: true,
				},
				id: 'chat.typing',
				payload,
				recipients: 'listed',
			}),
		).toThrow(/realtime-only and has no recipients/)
	})
})

describe('topicChannelNames', () => {
	it('lists the declared channels in a fixed order, realtime last', () => {
		const channels: TopicChannels<unknown> = {
			inApp: true,
			push: () => ({
				body: '',
				title: '',
			}),
			realtime: true,
		}

		expect(topicChannelNames(channels)).toEqual([
			'in_app',
			'push',
			'realtime',
		])
	})
})
