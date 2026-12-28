import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
	NotificationPayloadInvalidError,
	NotificationRecipientsInvalidError,
} from '@/notifications.errors.js'
import { stayOverdue, stayReceived } from '@/notifications.fixture.js'

import { defineNotificationRecipients } from '@/recipients/recipients.define.js'
import { normalizeRecipients } from '@/recipients/recipients.normalize.js'
import { defineTopic } from '@/topic/topic.define.js'

const TOPIC = 'custody.stay_received'

const noScope = {
	organization_id: null,
	workspace_id: null,
}

class ParticipantsResolver {
	resolve(): string[] {
		return []
	}
}

const participants = defineNotificationRecipients({
	id: 'event.participants',
	input: z.object({
		event_id: z.string().min(1),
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

function reasonOf(run: () => unknown): string | undefined {
	try {
		run()
	} catch (error) {
		expect(error).toBeInstanceOf(NotificationRecipientsInvalidError)

		return (error as NotificationRecipientsInvalidError).reason
	}

	return undefined
}

describe('normalizeRecipients — a listed topic', () => {
	it('keeps the people and the contacts, each person once, numbers as digits', () => {
		expect(
			normalizeRecipients(
				stayReceived,
				{
					recipient_contacts: [
						{
							email: 'Ana <ana@acme.com>',
							locale: 'pt-BR',
						},
						{
							locale: 'en',
							phone: '+55 (11) 98765-4321',
						},
					],
					recipient_user_ids: [
						' usr_1 ',
						'usr_1',
					],
				},
				noScope,
			),
		).toEqual({
			contacts: [
				{
					email: 'Ana <ana@acme.com>',
					locale: 'pt-BR',
					phone: null,
				},
				{
					email: null,
					locale: 'en',
					phone: '5511987654321',
				},
			],
			kind: 'people',
			user_ids: [
				'usr_1',
			],
		})
	})

	it('takes contacts alone — a code to an address without an account', () => {
		expect(
			normalizeRecipients(
				stayReceived,
				{
					recipient_contacts: [
						{
							email: 'new@acme.com',
							locale: 'en',
						},
					],
				},
				noScope,
			),
		).toMatchObject({
			kind: 'people',
			user_ids: [],
		})
	})

	it.each<
		[
			string,
			Record<string, unknown>,
			string,
		]
	>([
		[
			'nobody listed',
			{},
			'empty',
		],
		[
			'two empty lists',
			{
				recipient_contacts: [],
				recipient_user_ids: [],
			},
			'empty',
		],
		[
			'user ids that are no list',
			{
				recipient_user_ids: 'usr_1',
			},
			'user_id',
		],
		[
			'a blank user id',
			{
				recipient_user_ids: [
					' ',
				],
			},
			'user_id',
		],
		[
			'contacts that are no list',
			{
				recipient_contacts: {
					email: 'ana@acme.com',
				},
			},
			'shape',
		],
		[
			'a contact that is no object',
			{
				recipient_contacts: [
					null,
				],
			},
			'shape',
		],
		[
			'a contact without a locale',
			{
				recipient_contacts: [
					{
						email: 'ana@acme.com',
					},
				],
			},
			'locale',
		],
		[
			'a contact without an address or a number',
			{
				recipient_contacts: [
					{
						locale: 'en',
					},
				],
			},
			'shape',
		],
		[
			'an address that is no mailbox',
			{
				recipient_contacts: [
					{
						email: 'ana at acme',
						locale: 'en',
					},
				],
			},
			'email',
		],
		[
			'a blank address',
			{
				recipient_contacts: [
					{
						email: ' ',
						locale: 'en',
					},
				],
			},
			'email',
		],
		[
			'a number that is no number',
			{
				recipient_contacts: [
					{
						locale: 'en',
						phone: '1234',
					},
				],
			},
			'phone',
		],
		[
			'a group’s input',
			{
				recipient_user_ids: [
					'usr_1',
				],
				recipients_input: {
					event_id: 'evt_1',
				},
			},
			'group_only',
		],
	])('refuses %s', (_label, input, reason) => {
		expect(
			reasonOf(() => normalizeRecipients(stayReceived, input, noScope)),
		).toBe(reason)
	})

	it('names the topic on the error', () => {
		expect(() => normalizeRecipients(stayReceived, {}, noScope)).toThrow(
			expect.objectContaining({
				topic: TOPIC,
			}),
		)
	})
})

describe('normalizeRecipients — a team topic', () => {
	it('names the workspace’s team when the send has one, else the organization’s', () => {
		expect(
			normalizeRecipients(
				stayOverdue,
				{},
				{
					organization_id: 'org_1',
					workspace_id: 'wsp_1',
				},
			),
		).toEqual({
			kind: 'workspace',
			workspace_id: 'wsp_1',
		})
		expect(
			normalizeRecipients(
				stayOverdue,
				{},
				{
					organization_id: 'org_1',
					workspace_id: null,
				},
			),
		).toEqual({
			kind: 'organization',
			organization_id: 'org_1',
		})
	})

	it('refuses a send without a scope, and people or a group’s input given to it', () => {
		expect(reasonOf(() => normalizeRecipients(stayOverdue, {}, noScope))).toBe(
			'team_scope',
		)
		expect(
			reasonOf(() =>
				normalizeRecipients(
					stayOverdue,
					{
						recipient_contacts: [],
					},
					noScope,
				),
			),
		).toBe('listed_only')
		expect(
			reasonOf(() =>
				normalizeRecipients(
					stayOverdue,
					{
						recipients_input: {},
					},
					noScope,
				),
			),
		).toBe('group_only')
	})
})

describe('normalizeRecipients — a group topic', () => {
	it('carries the group and its input as the send passed it', () => {
		expect(
			normalizeRecipients(
				eventChanged,
				{
					recipients_input: {
						event_id: 'evt_1',
					},
				},
				noScope,
			),
		).toEqual({
			group: 'event.participants',
			input: {
				event_id: 'evt_1',
			},
			kind: 'group',
		})
	})

	it('refuses a send without the input, or people listed to it', () => {
		expect(reasonOf(() => normalizeRecipients(eventChanged, {}, noScope))).toBe(
			'recipients_input',
		)
		expect(
			reasonOf(() =>
				normalizeRecipients(
					eventChanged,
					{
						recipient_user_ids: [
							'usr_1',
						],
						recipients_input: {
							event_id: 'evt_1',
						},
					},
					noScope,
				),
			),
		).toBe('listed_only')
	})

	it('refuses an input the group’s schema refuses, naming its paths', () => {
		let thrown: unknown

		try {
			normalizeRecipients(
				eventChanged,
				{
					recipients_input: {
						event_id: '',
					},
				},
				noScope,
			)
		} catch (error) {
			thrown = error
		}

		expect(thrown).toBeInstanceOf(NotificationPayloadInvalidError)
		expect((thrown as NotificationPayloadInvalidError).paths).toEqual([
			'recipients_input.event_id',
		])
	})

	it('keeps only the name of an error the group’s schema throws', () => {
		const throwing = defineNotificationRecipients({
			id: 'event.throwing',
			input: z.object({}).transform(() => {
				throw new Error('secret value')
			}) as unknown as z.ZodType<Record<string, unknown>>,
			resolve: ParticipantsResolver,
		})
		const topic = defineTopic({
			category: 'event',
			channels: {
				inApp: true,
			},
			id: 'event.throwing',
			payload: z.object({}),
			recipients: throwing,
		})

		expect(() =>
			normalizeRecipients(
				topic,
				{
					recipients_input: {},
				},
				noScope,
			),
		).toThrow(
			expect.objectContaining({
				cause: 'Error',
				paths: [],
			}),
		)
	})
})

describe('normalizeRecipients — a realtime-only topic', () => {
	it('refuses it: such a topic has no recipients', () => {
		const typing = defineTopic({
			category: 'chat',
			channels: {
				realtime: true,
			},
			id: 'chat.typing',
			payload: z.object({}),
		})

		expect(reasonOf(() => normalizeRecipients(typing, {}, noScope))).toBe(
			'realtime_only',
		)
	})
})
