import {
	EVENT_IDENTIFIER_MAX_LENGTH,
	eventIdentifier,
} from '@turystack/nestjs-events'
import { describe, expect, it } from 'vitest'

import { NotificationPayloadInvalidError } from '@/notifications.errors.js'

import {
	deliveryKey,
	factIdentifier,
	inboxKey,
} from '@/delivery/delivery.key.js'

describe('deliveryKey', () => {
	it('is <channel>:<topic>:<recipient>:<identifier>', () => {
		expect(
			deliveryKey('email', 'custody.stay_received', 'usr_1', 'cst_1'),
		).toBe('email:custody.stay_received:usr_1:cst_1')
	})

	it('tells apart the channels and the recipients of one fact', () => {
		const keys = new Set([
			deliveryKey('email', 'custody.stay_received', 'usr_1', 'cst_1'),
			deliveryKey('push', 'custody.stay_received', 'usr_1', 'cst_1'),
			deliveryKey('email', 'custody.stay_received', 'usr_2', 'cst_1'),
		])

		expect(keys.size).toBe(3)
	})
})

describe('inboxKey', () => {
	it('is <topic>:<user_id>:<identifier> — one row per fact and person', () => {
		expect(inboxKey('custody.stay_received', 'usr_1', 'cst_1')).toBe(
			'custody.stay_received:usr_1:cst_1',
		)
	})
})

describe('factIdentifier', () => {
	it('keeps the caller identifier as given', () => {
		const identifier = eventIdentifier('cst_1', 'received')

		expect(factIdentifier('custody.stay_received', identifier)).toBe(identifier)
	})

	it('accepts the longest identifier that fits the event with the topic, and refuses one more character', () => {
		const longest = 'a'.repeat(
			EVENT_IDENTIFIER_MAX_LENGTH - 'custody.stay_received:'.length,
		)

		expect(factIdentifier('custody.stay_received', longest)).toBe(longest)
		expect(() =>
			factIdentifier('custody.stay_received', `${longest}a`),
		).toThrow(NotificationPayloadInvalidError)
	})

	it.each([
		undefined,
		null,
		'',
		'   ',
		42,
	])('refuses %j on identifier', (identifier) => {
		expect(() => factIdentifier('custody.stay_received', identifier)).toThrow(
			expect.objectContaining({
				code: 'notifications.payload_invalid',
				paths: [
					'identifier',
				],
				topic: 'custody.stay_received',
			}),
		)
	})
})
