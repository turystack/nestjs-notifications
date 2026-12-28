import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import {
	NotificationRecipientInvalidError,
	NotificationRecipientRequiredError,
	NotificationRenderError,
	NotificationTransportError,
} from '@/notifications.errors.js'
import { codeWhatsApp, shippedWhatsApp } from '@/templates.fixture.js'
import { createNotificationsTestingModule } from '@/testing.js'

import { MemoryWhatsAppTransport } from '@/whatsapp/transports/memory.transport.js'
import {
	MetaCloudApiError,
	MetaWhatsAppTransport,
	toMetaTemplateMessage,
} from '@/whatsapp/transports/meta.transport.js'
import { createWhatsAppTransport } from '@/whatsapp/transports/transport.factory.js'
import {
	defineWhatsApp,
	defineWhatsAppAuthentication,
	toWhatsAppLanguage,
} from '@/whatsapp/whatsapp.define.js'
import { toWhatsAppNumber } from '@/whatsapp/whatsapp.phone.js'
import {
	WHATSAPP_GRAPH_API_VERSION,
	type WhatsAppMessage,
} from '@/whatsapp/whatsapp.types.js'

/** A `fetch` that answers what Meta would — never the network. */
function fakeFetch(status: number, body: unknown) {
	return vi.fn(
		async (_url: string | URL | Request, _init?: RequestInit) =>
			new Response(JSON.stringify(body), {
				headers: {
					'Content-Type': 'application/json',
				},
				status,
			}),
	)
}

const message: WhatsAppMessage = {
	components: [
		{
			parameters: [
				{
					text: '482913',
					type: 'text',
				},
			],
			type: 'body',
		},
	],
	language: 'pt_BR',
	locale: 'pt-br',
	metadata: {
		'test-run': 'run-1',
	},
	name: 'sign_in_code',
	template: 'iam.code',
	to: '5511987654321',
}

// No test of this file reaches the network: the global `fetch` refuses.
beforeEach(() => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => {
			throw new Error('a test must never call the network')
		}),
	)
})

afterEach(() => {
	vi.unstubAllGlobals()
})

describe('toWhatsAppNumber', () => {
	it.each([
		[
			'+55 (11) 98765-4321',
			'5511987654321',
		],
		[
			'5511987654321',
			'5511987654321',
		],
		[
			' +1 415.555.0100 ',
			'14155550100',
		],
	])('%s → %s', (input, digits) => {
		expect(toWhatsAppNumber(input)).toBe(digits)
	})

	it.each([
		'',
		'   ',
		'4321-000',
		'011987654321',
		'+55 11 9876x4321',
		'1234567890123456',
		42,
		undefined,
	])('refuses %j', (input) => {
		expect(toWhatsAppNumber(input)).toBeUndefined()
	})
})

describe('toWhatsAppLanguage', () => {
	it.each([
		[
			'pt-br',
			'pt_BR',
		],
		[
			'pt_BR',
			'pt_BR',
		],
		[
			'en',
			'en',
		],
		[
			'EN-us',
			'en_US',
		],
	])('%s → %s', (locale, language) => {
		expect(toWhatsAppLanguage(locale)).toBe(language)
	})
})

describe('defineWhatsApp', () => {
	it('freezes the template and marks its channel', () => {
		expect(codeWhatsApp.channel).toBe('whatsapp')
		expect(Object.isFrozen(codeWhatsApp)).toBe(true)
	})

	it.each([
		[
			'a bad id',
			{
				components: () => [],
				id: 'Code',
				name: 'sign_in_code',
			},
			/id 'Code' must be lowercase/,
		],
		[
			'a bad name',
			{
				components: () => [],
				id: 'iam.code',
				name: 'Sign In',
			},
			/name: the template's name in WhatsApp Manager/,
		],
		[
			'no components',
			{
				id: 'iam.code',
				name: 'sign_in_code',
			},
			/needs components/,
		],
	])('throws at import on %s', (_, definition, message) => {
		expect(() => defineWhatsApp(definition as never)).toThrow(message)
	})

	it('needs a code reader on an authentication template', () => {
		expect(() =>
			defineWhatsAppAuthentication({
				id: 'iam.code',
				name: 'sign_in_code',
			} as never),
		).toThrow(/needs code/)
	})
})

describe('toMetaTemplateMessage', () => {
	it("is the Cloud API's template message — never the metadata", () => {
		expect(toMetaTemplateMessage(message)).toEqual({
			messaging_product: 'whatsapp',
			recipient_type: 'individual',
			template: {
				components: message.components,
				language: {
					code: 'pt_BR',
				},
				name: 'sign_in_code',
			},
			to: '5511987654321',
			type: 'template',
		})
	})
})

describe('MetaWhatsAppTransport (fetch mocked)', () => {
	it('posts the template message with the bearer token and answers the wamid', async () => {
		const fetch = fakeFetch(200, {
			contacts: [
				{
					input: '5511987654321',
					wa_id: '5511987654321',
				},
			],
			messages: [
				{
					id: 'wamid.HBgL',
				},
			],
			messaging_product: 'whatsapp',
		})
		const transport = new MetaWhatsAppTransport({
			accessToken: 'token-1',
			fetch,
			phoneNumberId: '106540352242922',
		})

		await expect(transport.send(message)).resolves.toEqual({
			messageId: 'wamid.HBgL',
		})

		const [url, init] = fetch.mock.calls[0] as [
			string,
			RequestInit,
		]

		expect(url).toBe(
			`https://graph.facebook.com/${WHATSAPP_GRAPH_API_VERSION}/106540352242922/messages`,
		)
		expect(init.method).toBe('POST')
		expect(init.headers).toEqual({
			Authorization: 'Bearer token-1',
			'Content-Type': 'application/json',
		})
		expect(JSON.parse(String(init.body))).toEqual(
			toMetaTemplateMessage(message),
		)
		expect(String(init.body)).not.toContain('run-1')
	})

	it('pins the Graph API version, overridable', () => {
		expect(WHATSAPP_GRAPH_API_VERSION).toMatch(/^v\d+\.\d+$/)
		expect(
			new MetaWhatsAppTransport({
				accessToken: 't',
				graphApiVersion: 'v24.0',
				phoneNumberId: '1',
			}).url,
		).toBe('https://graph.facebook.com/v24.0/1/messages')
		expect(
			() =>
				new MetaWhatsAppTransport({
					accessToken: 't',
					graphApiVersion: '24',
					phoneNumberId: '1',
				}),
		).toThrow(/must read like v27.0/)
	})

	it("fails with Meta's error code — never its message", async () => {
		const transport = new MetaWhatsAppTransport({
			accessToken: 'token-1',
			fetch: fakeFetch(400, {
				error: {
					code: 131026,
					message: 'Parameter value 482913 is not valid',
					type: 'OAuthException',
				},
			}),
			phoneNumberId: '1',
		})
		const error = await transport
			.send(message)
			.catch((caught: unknown) => caught)

		expect(error).toBeInstanceOf(MetaCloudApiError)
		expect(error).toMatchObject({
			code: '131026',
			status: 400,
		})
		// Meta's free text can quote a parameter — here the sign-in code.
		expect((error as Error).message).not.toContain('482913')
	})

	it('names the HTTP status when the body has no error code', async () => {
		const transport = new MetaWhatsAppTransport({
			accessToken: 'token-1',
			fetch: vi.fn(
				async () =>
					new Response('bad gateway', {
						status: 502,
					}),
			),
			phoneNumberId: '1',
		})

		await expect(transport.send(message)).rejects.toMatchObject({
			code: 'http_502',
		})
	})

	it('answers no id when Meta names none', async () => {
		const transport = new MetaWhatsAppTransport({
			accessToken: 'token-1',
			fetch: fakeFetch(200, {}),
			phoneNumberId: '1',
		})

		await expect(transport.send(message)).resolves.toEqual({})
	})

	it('needs the phone number id and the token', () => {
		expect(
			() =>
				new MetaWhatsAppTransport({
					accessToken: ' ',
					phoneNumberId: '1',
				}),
		).toThrow(/WHATSAPP_PHONE_NUMBER_ID.*WHATSAPP_ACCESS_TOKEN/)
	})
})

describe('createWhatsAppTransport', () => {
	it('keeps every message local by default — Meta is never called', async () => {
		const fetch = fakeFetch(200, {})
		const created = createWhatsAppTransport({
			accessToken: 'token-1',
			fetch,
			phoneNumberId: '1',
		})

		expect(created.delivery).toBe('local')
		expect(created.isInMemory).toBe(true)
		expect(created.transport).toBeInstanceOf(MemoryWhatsAppTransport)

		await created.transport.send(message)

		expect(fetch).not.toHaveBeenCalled()
		expect(createWhatsAppTransport(undefined).delivery).toBe('local')
	})

	it('sends through the Cloud API with meta', () => {
		const created = createWhatsAppTransport({
			accessToken: 'token-1',
			delivery: 'meta',
			phoneNumberId: '1',
		})

		expect(created.isInMemory).toBe(false)
		expect(created.transport).toBeInstanceOf(MetaWhatsAppTransport)
	})

	it('fails the boot on meta without its values, and on an unknown delivery', () => {
		expect(() =>
			createWhatsAppTransport({
				delivery: 'meta',
			}),
		).toThrow(/required/)
		expect(() =>
			createWhatsAppTransport({
				delivery: 'twilio' as never,
			}),
		).toThrow(/local, kapso or meta — got twilio/)
	})
})

describe('ChannelService on WhatsApp', () => {
	it('sends through the Cloud API transport and answers the wamid', async () => {
		const fetch = fakeFetch(200, {
			messages: [
				{
					id: 'wamid.1',
				},
			],
		})
		const messaging = createNotificationsTestingModule({
			templates: [
				codeWhatsApp,
			],
			whatsAppTransport: new MetaWhatsAppTransport({
				accessToken: 'token-1',
				fetch,
				phoneNumberId: '1',
			}),
		})

		await expect(
			messaging.channels.send(
				codeWhatsApp,
				{
					code: '482913',
				},
				{
					identifier: 'otp-1',
					locale: 'pt-BR',
					to: '+55 11 98765-4321',
				},
			),
		).resolves.toEqual({
			channel: 'whatsapp',
			locale: 'pt-BR',
			messageId: 'wamid.1',
			template: 'iam.code',
		})
		expect(fetch).toHaveBeenCalledOnce()
		expect(messaging.whatsApp).toEqual([])
	})

	it("wraps Meta's refusal as notifications.transport_failed with its code as cause", async () => {
		const logger = {
			error: vi.fn(),
			info: vi.fn(),
			warn: vi.fn(),
		}
		const messaging = createNotificationsTestingModule({
			logger,
			templates: [
				codeWhatsApp,
			],
			whatsAppTransport: new MetaWhatsAppTransport({
				accessToken: 'token-1',
				fetch: fakeFetch(400, {
					error: {
						code: 132001,
						message: 'Template name does not exist in the translation',
					},
				}),
				phoneNumberId: '1',
			}),
		})
		const error = await messaging.channels
			.send(
				codeWhatsApp,
				{
					code: '482913',
				},
				{
					identifier: 'otp-1',
					locale: 'en',
					to: '5511987654321',
				},
			)
			.catch((caught: unknown) => caught)

		expect(error).toBeInstanceOf(NotificationTransportError)
		expect(error).toMatchObject({
			cause: '132001',
			channel: 'whatsapp',
			transport: 'meta',
		})
		expect(logger.error).toHaveBeenCalledWith('message failed', {
			cause: '132001',
			channel: 'whatsapp',
			code: 'notifications.transport_failed',
			locale: 'en',
			template: 'iam.code',
			to: '5511987654321',
		})
	})

	it('keeps the message in the local inbox, in the language its locale maps to', async () => {
		const messaging = createNotificationsTestingModule({
			templates: [
				shippedWhatsApp,
			],
		})

		await messaging.channels.send(
			shippedWhatsApp,
			{
				order_number: 'A-1',
				tracking: 'track/A-1',
			},
			{
				identifier: 'order-1',
				locale: 'pt-BR',
				to: '5511987654321',
			},
		)

		expect(messaging.whatsApp).toEqual([
			expect.objectContaining({
				language: 'pt_BR',
				messageId: 'memory-1',
				name: 'order_shipped',
			}),
		])
	})

	it('refuses a missing or invalid number before sending', async () => {
		const messaging = createNotificationsTestingModule({
			templates: [
				codeWhatsApp,
			],
		})
		const publish = (to: string) =>
			messaging.channels.send(
				codeWhatsApp,
				{
					code: '482913',
				},
				{
					identifier: 'otp-1',
					locale: 'en',
					to,
				},
			)

		await expect(publish(' ')).rejects.toThrow(
			NotificationRecipientRequiredError,
		)
		await expect(publish('4321-000')).rejects.toThrow(
			NotificationRecipientInvalidError,
		)
		expect(messaging.whatsApp).toEqual([])
	})

	it('logs the number in clear, on the error and on the sent line — never the code', async () => {
		const logger = {
			error: vi.fn(),
			info: vi.fn(),
			warn: vi.fn(),
		}
		const messaging = createNotificationsTestingModule({
			logger,
			templates: [
				codeWhatsApp,
			],
		})
		const options = {
			identifier: 'otp-1',
			locale: 'en',
		}
		let invalid: unknown

		try {
			await messaging.channels.send(
				codeWhatsApp,
				{
					code: '482913',
				},
				{
					...options,
					to: '4321-000',
				},
			)
		} catch (error) {
			invalid = error
		}

		expect(invalid).toBeInstanceOf(NotificationRecipientInvalidError)
		expect(invalid).toMatchObject({
			to: '4321-000',
		})

		await messaging.channels.send(
			codeWhatsApp,
			{
				code: '482913',
			},
			{
				...options,
				to: '+55 11 98765-4321',
			},
		)

		expect(logger.info).toHaveBeenCalledWith(
			'message sent',
			expect.objectContaining({
				channel: 'whatsapp',
				to: '5511987654321',
			}),
		)
		// The code is a secret: no line carries it.
		expect(JSON.stringify(logger.info.mock.calls)).not.toContain('482913')
	})

	it('refuses properties the schema rejects, and a code above 15 characters at render', async () => {
		const messaging = createNotificationsTestingModule({
			templates: [
				codeWhatsApp,
			],
		})

		await expect(
			messaging.channels.send(
				codeWhatsApp,
				{
					code: '1',
				},
				{
					identifier: 'otp-1',
					locale: 'en',
					to: '5511987654321',
				},
			),
		).rejects.toThrow(/data is invalid/)
		await expect(
			messaging.channels.render(
				codeWhatsApp,
				{
					code: '1234567890123456',
				},
				'en',
			),
		).rejects.toMatchObject({
			cause: 'RangeError',
			code: 'notifications.render_failed',
		})
	})

	it('refuses a component whose parameter has no value', async () => {
		const blank = defineWhatsApp<{
			name: string
		}>({
			components: (properties) => [
				{
					parameters: [
						{
							text: properties.name,
							type: 'text',
						},
					],
					type: 'body',
				},
			],
			id: 'iam.blank',
			name: 'blank',
			properties: z.object({
				name: z.string(),
			}),
		})
		const messaging = createNotificationsTestingModule({
			templates: [
				blank,
			],
		})

		await expect(
			messaging.channels.render(
				blank,
				{
					name: ' ',
				},
				'en',
			),
		).rejects.toBeInstanceOf(NotificationRenderError)
	})

	it('renders the values the message carries, without sending', async () => {
		const messaging = createNotificationsTestingModule({
			locales: [
				'en',
				'pt-br',
			],
			templates: [
				codeWhatsApp,
			],
		})

		await expect(
			messaging.channels.render(
				codeWhatsApp,
				{
					code: '482913',
				},
				'pt-BR',
			),
		).resolves.toMatchObject({
			language: 'pt_BR',
			locale: 'pt-br',
			name: 'sign_in_code',
		})
		expect(messaging.whatsApp).toEqual([])
	})
})
