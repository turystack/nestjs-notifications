import { describe, expect, it } from 'vitest'

import { NotificationRenderError } from '@/notifications.errors.js'
import { shippedWhatsApp } from '@/templates.fixture.js'

import {
	defineWhatsApp,
	type WhatsAppComponent,
} from '@/whatsapp/whatsapp.define.js'
import { renderWhatsAppTemplate } from '@/whatsapp/whatsapp.render.js'

function templateOf(components: () => readonly WhatsAppComponent[]) {
	return defineWhatsApp({
		components,
		id: 'orders.render_probe',
		name: 'render_probe',
	})
}

describe('renderWhatsAppTemplate', () => {
	it('renders the name, the language the template maps and the components', () => {
		expect(
			renderWhatsAppTemplate(
				shippedWhatsApp,
				{
					order_number: '42',
					tracking: 'BR1',
				},
				'pt-BR',
			),
		).toMatchObject({
			language: 'pt_BR',
			locale: 'pt-BR',
			name: 'order_shipped',
		})
	})

	it('accepts filled coupon and payload parameters', () => {
		const template = templateOf(
			() =>
				[
					{
						index: '0',
						parameters: [
							{
								coupon_code: 'SAVE10',
								type: 'coupon_code',
							},
						],
						sub_type: 'copy_code',
						type: 'button',
					},
					{
						index: '1',
						parameters: [
							{
								payload: 'yes',
								type: 'payload',
							},
						],
						sub_type: 'quick_reply',
						type: 'button',
					},
				] as unknown as readonly WhatsAppComponent[],
		)

		expect(renderWhatsAppTemplate(template, {}, 'en').components).toHaveLength(
			2,
		)
	})

	it.each<
		[
			string,
			unknown,
		]
	>([
		[
			'an empty text',
			[
				{
					parameters: [
						{
							text: ' ',
							type: 'text',
						},
					],
					type: 'body',
				},
			],
		],
		[
			'an empty coupon',
			[
				{
					parameters: [
						{
							coupon_code: '',
							type: 'coupon_code',
						},
					],
					type: 'button',
				},
			],
		],
		[
			'an empty payload',
			[
				{
					parameters: [
						{
							payload: '',
							type: 'payload',
						},
					],
					type: 'button',
				},
			],
		],
		[
			'a parameter of an unknown type',
			[
				{
					parameters: [
						{
							type: 'image',
						},
					],
					type: 'header',
				},
			],
		],
		[
			'a component without a parameter list',
			[
				{
					parameters: 'x',
					type: 'body',
				},
			],
		],
	])('refuses %s as empty_parameter', (_label, components) => {
		const template = templateOf(
			() => components as readonly WhatsAppComponent[],
		)

		expect(() => renderWhatsAppTemplate(template, {}, 'en')).toThrow(
			expect.objectContaining({
				cause: 'empty_parameter',
			}),
		)
	})

	it('refuses an empty language and components that are no list', () => {
		const emptyLanguage = defineWhatsApp({
			components: () => [],
			id: 'orders.no_language',
			language: () => ' ',
			name: 'no_language',
		})
		const noList = templateOf(() => 'x' as never)

		expect(() => renderWhatsAppTemplate(emptyLanguage, {}, 'en')).toThrow(
			expect.objectContaining({
				cause: 'empty_language',
			}),
		)
		expect(() => renderWhatsAppTemplate(noList, {}, 'en')).toThrow(
			NotificationRenderError,
		)
		expect(() => renderWhatsAppTemplate(noList, {}, 'en')).toThrow(
			expect.objectContaining({
				cause: 'no_components',
			}),
		)
	})
})
