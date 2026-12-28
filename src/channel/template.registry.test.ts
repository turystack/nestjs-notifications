import { describe, expect, it } from 'vitest'

import type { AnyNotificationTemplate } from '@/notifications.types.js'

import { createTemplateRegistry } from '@/channel/template.registry.js'

function template(channel: string | undefined, id: string) {
	return {
		channel,
		id,
	} as unknown as AnyNotificationTemplate
}

describe('createTemplateRegistry', () => {
	it('keeps an e-mail and a WhatsApp template of one id apart', () => {
		const email = template('email', 'iam.code')
		const whatsApp = template('whatsapp', 'iam.code')
		const registry = createTemplateRegistry([
			email,
			whatsApp,
		])

		expect(registry.get('email', 'iam.code')).toBe(email)
		expect(registry.get('whatsapp', 'iam.code')).toBe(whatsApp)
		expect(registry.get('email', 'iam.other')).toBeUndefined()
	})

	it('takes the same template twice, and refuses two of one id', () => {
		const invite = template('email', 'iam.invite')

		expect(
			createTemplateRegistry([
				invite,
				invite,
			]).get('email', 'iam.invite'),
		).toBe(invite)
		expect(() =>
			createTemplateRegistry([
				invite,
				template('email', 'iam.invite'),
			]),
		).toThrow("two email templates share the id 'iam.invite'")
	})

	it.each([
		[
			'with no channel',
			template(undefined, 'iam.plain'),
			'iam.plain',
		],
		[
			'of a channel that does not exist',
			template('sms', 'iam.sms'),
			'iam.sms',
		],
		[
			'that is undefined, as a cyclic import leaves it',
			undefined as unknown as AnyNotificationTemplate,
			'undefined',
		],
	])('refuses a template %s', (_case, broken, id) => {
		expect(() =>
			createTemplateRegistry([
				broken,
			]),
		).toThrow(
			`template '${id}' has no channel — declare it with defineEmail or defineWhatsApp`,
		)
	})
})
