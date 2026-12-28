import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
	codeRequested,
	invoiceOverdue,
	stayReceived,
} from '@/notifications.fixture.js'
import { codeWhatsApp } from '@/templates.fixture.js'

import { defineNotificationRecipients } from '@/recipients/recipients.define.js'
import { defineTopic } from '@/topic/topic.define.js'
import {
	assertRecipientGroups,
	createTopicRegistry,
} from '@/topic/topic.registry.js'

describe('createTopicRegistry', () => {
	it('finds a topic by id and lists them in order', () => {
		const registry = createTopicRegistry([
			stayReceived,
			invoiceOverdue,
		])

		expect(registry.get('custody.stay_received')).toBe(stayReceived)
		expect(registry.get('custody.unknown')).toBeUndefined()
		expect(registry.list()).toEqual([
			stayReceived,
			invoiceOverdue,
		])
	})

	it('gathers each template once, even when two topics share it', () => {
		const again = defineTopic({
			category: 'iam',
			channels: {
				whatsapp: {
					template: codeWhatsApp,
				},
			},
			id: 'iam.code_resent',
			payload: z.object({
				code: z.string(),
			}),
			recipients: 'listed',
		})
		const registry = createTopicRegistry([
			codeRequested,
			again,
			codeRequested,
		])

		expect(
			registry.templates().map(({ channel, id }) => `${channel}:${id}`),
		).toEqual([
			'email:iam.code',
			'whatsapp:iam.code',
		])
		expect(registry.list()).toHaveLength(2)
	})

	it('refuses two different topics with one id', () => {
		const twin = defineTopic({
			category: 'custody',
			channels: {
				inApp: true,
			},
			id: 'custody.stay_received',
			payload: z.object({}),
			recipients: 'listed',
		})

		expect(() =>
			createTopicRegistry([
				stayReceived,
				twin,
			]),
		).toThrow(/two topics share the id 'custody.stay_received'/)
	})

	it('refuses an entry not declared with defineTopic', () => {
		expect(() =>
			createTopicRegistry([
				{
					id: 'custody.raw',
				} as never,
			]),
		).toThrow(/topic 'custody.raw' was not declared with defineTopic/)
		expect(() =>
			createTopicRegistry([
				undefined as never,
			]),
		).toThrow(/topic 'undefined'/)
	})
})

describe('createTopicRegistry — recipient groups', () => {
	class ParticipantsResolver {
		resolve(): string[] {
			return []
		}
	}

	const participants = defineNotificationRecipients({
		id: 'event.participants',
		input: z.object({}),
		resolve: ParticipantsResolver,
	})

	function eventTopic(
		id: string,
		recipients: typeof participants = participants,
	) {
		return defineTopic({
			category: 'event',
			channels: {
				inApp: true,
			},
			id,
			payload: z.object({}),
			recipients,
		})
	}

	it('lists each group the topics point at once', () => {
		const registry = createTopicRegistry([
			eventTopic('event.changed'),
			eventTopic('event.reminded'),
			stayReceived,
		])

		expect(registry.groups()).toEqual([
			participants,
		])
	})

	it('refuses two different groups under one id', () => {
		const twin = defineNotificationRecipients({
			id: 'event.participants',
			input: z.object({}),
			resolve: ParticipantsResolver,
		})

		expect(() =>
			createTopicRegistry([
				eventTopic('event.changed'),
				eventTopic('event.reminded', twin),
			]),
		).toThrow(/two recipient groups share the id 'event.participants'/)
	})
})

describe('assertRecipientGroups', () => {
	class ParticipantsResolver {
		resolve(): string[] {
			return []
		}
	}

	const participants = defineNotificationRecipients({
		id: 'event.participants',
		input: z.object({}),
		resolve: ParticipantsResolver,
	})
	const registry = createTopicRegistry([
		defineTopic({
			category: 'event',
			channels: {
				inApp: true,
			},
			id: 'event.changed',
			payload: z.object({}),
			recipients: participants,
		}),
		stayReceived,
	])

	it('passes when every group has a resolver', () => {
		expect(() =>
			assertRecipientGroups(registry, () => new ParticipantsResolver()),
		).not.toThrow()
	})

	it('names the group, its provider and the topics that send to it when one has none', () => {
		expect(() => assertRecipientGroups(registry, () => undefined)).toThrow(
			"[NotificationsModule] recipient group 'event.participants' (ParticipantsResolver, sent by 'event.changed') has no resolver — register its provider in the domain's module",
		)
	})

	it('passes with no group at all', () => {
		expect(() =>
			assertRecipientGroups(
				createTopicRegistry([
					stayReceived,
				]),
				() => undefined,
			),
		).not.toThrow()
	})
})
