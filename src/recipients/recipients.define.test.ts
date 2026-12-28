import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
	defineNotificationRecipients,
	isRecipientGroup,
} from '@/recipients/recipients.define.js'

class ParticipantsResolver {
	resolve(): string[] {
		return []
	}
}

const input = z.object({
	event_id: z.string(),
})

describe('defineNotificationRecipients', () => {
	it('freezes the group with its id, input and resolver', () => {
		const group = defineNotificationRecipients({
			id: 'event.participants',
			input,
			resolve: ParticipantsResolver,
		})

		expect(group).toEqual({
			id: 'event.participants',
			input,
			kind: 'recipient_group',
			resolve: ParticipantsResolver,
		})
		expect(Object.isFrozen(group)).toBe(true)
		expect(isRecipientGroup(group)).toBe(true)
	})

	it.each([
		[
			'an id that is not domain.name',
			{
				id: 'participants',
				input,
				resolve: ParticipantsResolver,
			},
			/id 'participants' must be lowercase and dot-separated/,
		],
		[
			'an input that is no zod schema',
			{
				id: 'event.participants',
				input: {},
				resolve: ParticipantsResolver,
			},
			/input must be a zod schema/,
		],
		[
			'a resolve that is no class',
			{
				id: 'event.participants',
				input,
				resolve: new ParticipantsResolver(),
			},
			/resolve must be the provider class/,
		],
	])('refuses %s', (_label, definition, message) => {
		expect(() => defineNotificationRecipients(definition as never)).toThrow(
			message,
		)
	})
})

describe('isRecipientGroup', () => {
	it.each([
		'team',
		'listed',
		null,
		undefined,
		{
			id: 'event.participants',
		},
	])('is false for %j', (value) => {
		expect(isRecipientGroup(value)).toBe(false)
	})
})
