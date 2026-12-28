import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
	architectureLocales,
	describeArchitecture,
	describeNotificationsArchitecture,
	resetNotificationsArchitecture,
} from '@/architecture.js'

import { defineEmail } from '@/email/email.define.js'
import { defineTopic } from '@/topic/topic.define.js'
import {
	defineWhatsApp,
	defineWhatsAppAuthentication,
} from '@/whatsapp/whatsapp.define.js'

const I18N = Symbol.for('@turystack/nestjs-i18n:architecture')
const scope = globalThis as Record<symbol, unknown>

function defineTemplates() {
	const codeEmail = defineEmail({
		id: 'iam.code',
		render: () => <p>code</p>,
		subject: () => 'Code',
	})
	const welcomeEmail = defineEmail({
		id: 'iam.welcome',
		render: () => <p>welcome</p>,
		subject: () => 'Welcome',
	})
	const codeWhatsApp = defineWhatsAppAuthentication<{
		code: string
	}>({
		code: (properties) => properties.code,
		id: 'iam.code',
		name: 'sign_in_code',
	})
	const shippedWhatsApp = defineWhatsApp({
		components: () => [],
		id: 'orders.shipped',
		language: (locale) => (locale === 'en' ? 'en_US' : 'pt_BR'),
		name: 'order_shipped',
	})

	defineWhatsApp({
		components: () => [],
		id: 'billing.reminder',
		name: 'payment_reminder',
	})

	return {
		codeEmail,
		codeWhatsApp,
		shippedWhatsApp,
		welcomeEmail,
	}
}

function defineAll() {
	const templates = defineTemplates()

	defineTopic({
		category: 'iam',
		channels: {
			email: {
				template: templates.codeEmail,
			},
			whatsapp: {
				template: templates.codeWhatsApp,
			},
		},
		id: 'iam.code_requested',
		mandatory: true,
		payload: z.object({
			code: z.string(),
		}),
		recipients: 'listed',
	})
	defineTopic({
		category: 'iam',
		channels: {
			email: {
				template: templates.welcomeEmail,
			},
			inApp: true,
		},
		id: 'iam.user_signed_up',
		payload: z.object({}),
		recipients: 'listed',
	})
	defineTopic({
		audience: 'member',
		category: 'orders',
		channels: {
			inApp: true,
			push: () => ({
				body: 'b',
				title: 't',
			}),
			realtime: true,
			whatsapp: {
				template: templates.shippedWhatsApp,
			},
		},
		id: 'orders.order_shipped',
		payload: z.object({}),
		recipients: 'listed',
	})
}

describe('describeNotificationsArchitecture', () => {
	let saved: unknown

	beforeEach(() => {
		saved = scope[I18N]
		scope[I18N] = {
			fallbacks: [
				'pt-br',
			],
			locales: [
				'pt-br',
				'en',
				'es',
			],
		}
		resetNotificationsArchitecture()
	})

	afterEach(() => {
		scope[I18N] = saved
		resetNotificationsArchitecture()
	})

	it('describes nothing before a topic or a template is defined', () => {
		expect(describeNotificationsArchitecture()).toEqual([])
	})

	it('lists the topics by id: category, audience, mandatory, channels and templates', () => {
		defineAll()
		const [topics] = describeNotificationsArchitecture()

		expect(topics).toEqual({
			items: [
				{
					audience: null,
					category: 'iam',
					channels: [
						'email',
						'whatsapp',
					],
					delivery: 'queued',
					id: 'iam.code_requested',
					mandatory: true,
					permission: null,
					recipients: 'listed',
					templates: {
						email: 'iam.code',
						whatsapp: 'iam.code',
					},
				},
				{
					audience: null,
					category: 'iam',
					channels: [
						'in_app',
						'email',
					],
					delivery: 'queued',
					id: 'iam.user_signed_up',
					mandatory: false,
					permission: null,
					recipients: 'listed',
					templates: {
						email: 'iam.welcome',
					},
				},
				{
					audience: 'member',
					category: 'orders',
					channels: [
						'in_app',
						'whatsapp',
						'push',
						'realtime',
					],
					delivery: 'queued',
					id: 'orders.order_shipped',
					mandatory: false,
					permission: null,
					recipients: 'listed',
					templates: {
						whatsapp: 'orders.shipped',
					},
				},
			],
			section: 'notifications',
			source: '@turystack/nestjs-notifications',
			version: 1,
		})
	})

	it('lists the e-mails by id, with the topics that send them and the locales', () => {
		defineAll()
		const [, emails] = describeNotificationsArchitecture()

		expect(emails).toEqual({
			items: [
				{
					id: 'iam.code',
					languages: [
						'en',
						'es',
						'pt-br',
					],
					topics: [
						'iam.code_requested',
					],
				},
				{
					id: 'iam.welcome',
					languages: [
						'en',
						'es',
						'pt-br',
					],
					topics: [
						'iam.user_signed_up',
					],
				},
			],
			section: 'emails',
			source: '@turystack/nestjs-notifications',
			version: 1,
		})
	})

	it('lists the WhatsApp templates with their Meta name, category and language codes', () => {
		defineAll()
		const [, , whatsApp] = describeArchitecture()

		expect(whatsApp.section).toBe('whatsapp')
		expect(whatsApp.items).toEqual([
			{
				category: null,
				id: 'billing.reminder',
				languages: [
					'en',
					'es',
					'pt_BR',
				],
				name: 'payment_reminder',
				topics: [],
			},
			{
				category: 'authentication',
				id: 'iam.code',
				languages: [
					'en',
					'es',
					'pt_BR',
				],
				name: 'sign_in_code',
				topics: [
					'iam.code_requested',
				],
			},
			{
				category: null,
				id: 'orders.shipped',
				languages: [
					'en_US',
					'pt_BR',
				],
				name: 'order_shipped',
				topics: [
					'orders.order_shipped',
				],
			},
		])
	})

	it('reads no language when no locale was recorded', () => {
		scope[I18N] = undefined
		defineAll()

		expect(architectureLocales()).toEqual([])
		for (const section of describeNotificationsArchitecture().slice(1)) {
			for (const item of section.items) {
				expect(item.languages).toEqual([])
			}
		}
	})

	it('starts a template over when its base definer runs again', () => {
		defineAll()
		defineWhatsApp({
			components: () => [],
			id: 'iam.code',
			name: 'sign_in_code_v2',
		})

		const [, , whatsApp] = describeNotificationsArchitecture()
		expect(whatsApp.items.find(({ id }) => id === 'iam.code')).toMatchObject({
			category: null,
			name: 'sign_in_code_v2',
		})
	})

	it('is plain JSON on globalThis, with no environment value', () => {
		process.env.NOTIFICATIONS_ARCHITECTURE_PROBE = 'segredo-xyz'
		try {
			defineAll()
			const sections = describeNotificationsArchitecture()
			const json = JSON.stringify(sections)

			expect(JSON.parse(json)).toEqual(sections)
			expect(json).not.toContain('segredo-xyz')
			expect(
				scope[Symbol.for('@turystack/nestjs-notifications:architecture')],
			).toBeDefined()
		} finally {
			delete process.env.NOTIFICATIONS_ARCHITECTURE_PROBE
		}
	})
})
