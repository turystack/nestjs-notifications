import { isLogged } from '@turystack/exceptions'
import type { I18nTranslator } from '@turystack/nestjs-i18n'
import { createRedactor, REDACTED } from '@turystack/nestjs-logger'
import { Html, Text } from 'react-email'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import {
	NotificationI18nMissingError,
	NotificationLocaleRequiredError,
	NotificationPropertiesInvalidError,
	NotificationRecipientRequiredError,
	NotificationRenderError,
	NotificationTemplateUnknownError,
	NotificationTransportError,
} from '@/notifications.errors.js'
import type {
	NotificationsLogger,
	NotificationsRuntime,
} from '@/notifications.runtime.js'
import {
	fixtureTranslator,
	inviteEmail,
	receiptEmail,
} from '@/templates.fixture.js'
import { createNotificationsTestingModule } from '@/testing.js'

import { createAlertRegistry } from '@/alert/alert.registry.js'
import { ChannelService } from '@/channel/channel.service.js'
import { createTemplateRegistry } from '@/channel/template.registry.js'
import { recipientDomains } from '@/email/email.address.js'
import { defineEmail } from '@/email/email.define.js'
import type { EmailTransport } from '@/email/transports/transport.interface.js'
import { createTopicRegistry } from '@/topic/topic.registry.js'

const inviteProperties = {
	inviterName: 'Ana',
	orgName: 'Acme',
	url: 'https://app.acme.com/invite/1',
}

function setup(
	overrides: Partial<
		Parameters<typeof createNotificationsTestingModule>[0]
	> = {},
) {
	const logger = {
		error: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
	} satisfies NotificationsLogger

	const email = createNotificationsTestingModule({
		locales: [
			'en',
			'pt-BR',
		],
		logger,
		templates: [
			inviteEmail,
			receiptEmail,
		],
		translator: fixtureTranslator,
		...overrides,
	})

	return {
		...email,
		logger,
	}
}

describe('ChannelService.send — checks', () => {
	it('rejects an unregistered template before rendering', async () => {
		const email = setup({
			templates: [
				receiptEmail,
			],
		})

		await expect(async () =>
			email.channels.send(inviteEmail, inviteProperties, {
				identifier: 'fact-1',
				locale: 'en',
				to: 'bia@acme.com',
			}),
		).rejects.toThrow(NotificationTemplateUnknownError)
	})

	it.each([
		undefined,
		'',
		'  ',
	])('requires a locale (%j)', async (locale) => {
		const email = setup()

		await expect(async () =>
			email.channels.send(inviteEmail, inviteProperties, {
				identifier: 'fact-1',
				locale: locale as string,
				to: 'bia@acme.com',
			}),
		).rejects.toThrow(NotificationLocaleRequiredError)
	})

	it('requires a recipient', async () => {
		const email = setup()
		let thrown: unknown

		try {
			await email.channels.send(inviteEmail, inviteProperties, {
				identifier: 'fact-1',
				locale: 'en',
				to: [
					' ',
				],
			})
		} catch (error) {
			thrown = error
		}

		expect(thrown).toBeInstanceOf(NotificationRecipientRequiredError)
		// Refused before any line was written: left to the exception filter.
		expect(email.logger.error).not.toHaveBeenCalled()
		expect(isLogged(thrown)).toBe(false)
	})

	it('validates properties against the template schema, naming paths only', async () => {
		const email = setup()
		let thrown: unknown

		try {
			await email.channels.send(
				receiptEmail,
				{
					amount: -5,
					paidAt: new Date(),
				},
				{
					identifier: 'fact-1',
					locale: 'en',
					to: 'bia@acme.com',
				},
			)
		} catch (error) {
			thrown = error
		}

		expect(thrown).toBeInstanceOf(NotificationPropertiesInvalidError)
		expect((thrown as NotificationPropertiesInvalidError).paths).toEqual([
			'amount',
		])
		expect((thrown as NotificationPropertiesInvalidError).code).toBe(
			'notifications.properties_invalid',
		)
		expect((thrown as NotificationPropertiesInvalidError).message).toBe(
			'The message data is invalid.',
		)
	})

	it('rejects properties that are not an object', async () => {
		const email = setup()

		await expect(async () =>
			email.channels.send(inviteEmail, null as never, {
				identifier: 'fact-1',
				locale: 'en',
				to: 'bia@acme.com',
			}),
		).rejects.toThrow(NotificationPropertiesInvalidError)
	})

	it('carries cc, replyTo and from overrides', async () => {
		const email = setup({
			replyTo: 'support@acme.com',
		})

		await email.channels.send(inviteEmail, inviteProperties, {
			cc: 'cc@acme.com',
			from: 'Billing <billing@acme.com>',
			identifier: 'fact-1',
			locale: 'en',
			replyTo: 'owner@acme.com',
			to: 'bia@acme.com',
		})
		expect(email.emails[0]).toMatchObject({
			cc: [
				'cc@acme.com',
			],
			from: 'Billing <billing@acme.com>',
			replyTo: [
				'owner@acme.com',
			],
		})

		await email.channels.send(inviteEmail, inviteProperties, {
			identifier: 'fact-1',
			locale: 'en',
			to: 'bia@acme.com',
		})

		expect(email.emails[1]?.replyTo).toEqual([
			'support@acme.com',
		])
	})
})

describe('ChannelService headers', () => {
	it('carries the extra headers into the transport', async () => {
		const email = setup({
			templates: [
				inviteEmail,
			],
		})

		await email.channels.send(inviteEmail, inviteProperties, {
			headers: {
				'X-Entity-Ref-ID': 'ref-1',
			},
			identifier: 'fact-1',
			locale: 'en',
			to: 'bia@acme.com',
		})
		await email.channels.send(inviteEmail, inviteProperties, {
			identifier: 'fact-1',
			locale: 'en',
			to: 'bia@acme.com',
		})

		expect(email.emails[0]?.headers).toEqual({
			'X-Entity-Ref-ID': 'ref-1',
		})
		expect(email.emails[1]?.headers).toEqual({})
	})

	it.each<{
		headers: Record<string, string>
		reason: string
	}>([
		{
			headers: {
				'X-Bad': 'one\r\nBcc: evil@acme.com',
			},
			reason: 'a line break in the value',
		},
		{
			headers: {
				'X:Bad': 'value',
			},
			reason: 'a colon in the name',
		},
		{
			headers: {
				'X-Long': 'a'.repeat(997),
			},
			reason: 'more than 996 characters',
		},
	])('refuses $reason before anything is sent', async ({ headers }) => {
		const email = setup({
			templates: [
				inviteEmail,
			],
		})

		await expect(async () =>
			email.channels.send(inviteEmail, inviteProperties, {
				headers,
				identifier: 'fact-1',
				locale: 'en',
				to: 'bia@acme.com',
			}),
		).rejects.toThrow(/header/u)
	})
})

describe('ChannelService.send / deliver', () => {
	it('falls back to the resolved locale and passes it to the template', async () => {
		const email = setup()

		const sent = await email.channels.send(
			receiptEmail,
			{
				amount: 12.5,
				paidAt: new Date('2026-10-01T00:00:00Z'),
			},
			{
				identifier: 'fact-1',
				locale: 'fr',
				to: 'bia@acme.com',
			},
		)

		expect(sent.locale).toBe('en')
		expect(email.emails[0]?.locale).toBe('en')
		expect(email.emails[0]?.text).toContain('$12.50 on 2026-10-01')
	})

	it('logs the template, locale, message id and the recipients in clear — never a property', async () => {
		const email = setup()

		await email.channels.send(inviteEmail, inviteProperties, {
			bcc: 'audit@Audit.io',
			identifier: 'fact-1',
			locale: 'en',
			to: [
				'Bia <bia@acme.com>',
				'carl@acme.com',
			],
		})

		expect(email.logger.info).toHaveBeenCalledWith('message sent', {
			bcc: [
				'audit@Audit.io',
			],
			channel: 'email',
			domains: [
				'acme.com',
				'audit.io',
			],
			locale: 'en',
			message_id: 'memory-1',
			recipients: 3,
			template: 'iam.invite',
			to: [
				'Bia <bia@acme.com>',
				'carl@acme.com',
			],
			transport: 'memory',
		})
		// A property can be a secret (a link's token): it stays out.
		expect(JSON.stringify(email.logger.info.mock.calls)).not.toMatch(
			/Ana|invite\/1/,
		)
	})

	it('wraps a transport failure as notifications.transport_failed with the provider code only', async () => {
		const failing: EmailTransport = {
			name: 'ses',
			send: async () => {
				throw Object.assign(
					new Error('Message rejected: "Your sign-in code is 482913"'),
					{
						name: 'MessageRejected',
					},
				)
			},
		}
		const email = setup({
			transport: failing,
		})

		const error = await email.channels
			.send(inviteEmail, inviteProperties, {
				identifier: 'fact-1',
				locale: 'en',
				to: 'bia@acme.com',
			})
			.catch((caught: unknown) => caught)

		expect(error).toBeInstanceOf(NotificationTransportError)
		expect(error).toMatchObject({
			cause: 'MessageRejected',
			code: 'notifications.transport_failed',
			message: 'The message could not be delivered.',
			transport: 'ses',
		})
		expect(email.logger.error).toHaveBeenCalledWith('message failed', {
			cause: 'MessageRejected',
			channel: 'email',
			code: 'notifications.transport_failed',
			locale: 'en',
			template: 'iam.invite',
			to: [
				'bia@acme.com',
			],
		})
		// The recipient reads in clear; the provider's free text, which can echo
		// a secret of the message, stays out.
		expect(JSON.stringify(email.logger.error.mock.calls)).not.toContain(
			'482913',
		)
		// `email failed` is the record: the exception filter skips it.
		expect(isLogged(error)).toBe(true)
		expect(Object.keys(error as object)).not.toContain('logged')
	})

	it('logs an unexpected error whole: its message in clear, a secret key masked', async () => {
		const email = setup()
		const runtime = runtimeOf(email.channels)
		const service = new ChannelService({
			...runtime,
			templates: {
				...runtime.templates,
				get: () => {
					throw Object.assign(
						new Error('registry unavailable for bia@acme.com'),
						{
							accessToken: 'tok-123',
						},
					)
				},
			} as unknown as NotificationsRuntime['templates'],
		})

		await expect(
			service.deliver({
				channel: 'email',
				identifier: 'request-1',
				locale: 'en',
				properties: inviteProperties,
				template: 'iam.invite',
				to: [
					'bia@acme.com',
				],
			}),
		).rejects.toThrow('registry unavailable')
		expect(email.logger.error).toHaveBeenCalledWith('message failed', {
			channel: 'email',
			code: 'unexpected',
			error: expect.any(Error),
			locale: 'en',
			template: 'iam.invite',
			to: [
				'bia@acme.com',
			],
		})

		const [, line] = email.logger.error.mock.calls[0] as [
			string,
			Record<string, unknown>,
		]
		const masked = createRedactor()(line) as {
			error: Record<string, unknown>
		}

		// The address reads in clear; only the credential key is masked.
		expect(masked.error).toMatchObject({
			accessToken: REDACTED,
			message: 'registry unavailable for bia@acme.com',
			name: 'Error',
		})
	})

	it('wraps a throwing i18n lookup as notifications.render_failed', async () => {
		const email = setup()
		const service = new ChannelService({
			...runtimeOf(email.channels),
			i18n: () => {
				throw new Error('secret bia@acme.com')
			},
		})

		await expect(
			service.render(inviteEmail, inviteProperties, 'en'),
		).rejects.toMatchObject({
			cause: 'Error',
			code: 'notifications.render_failed',
			message: 'The message could not be rendered.',
		})
	})

	it('deliver rejects an id no forRoot registered', async () => {
		const email = setup()

		await expect(
			email.channels.deliver({
				channel: 'email',
				identifier: 'request-1',
				locale: 'en',
				properties: {},
				template: 'iam.gone',
				to: [
					'bia@acme.com',
				],
			}),
		).rejects.toThrow(NotificationTemplateUnknownError)
		expect(email.logger.error).toHaveBeenCalledWith(
			'message failed',
			expect.objectContaining({
				code: 'notifications.template_unknown',
			}),
		)
	})

	it('deliver re-checks locale and recipients', async () => {
		const email = setup()
		const base = {
			channel: 'email' as const,
			identifier: 'request-1',
			properties: inviteProperties,
			template: 'iam.invite',
		}

		await expect(
			email.channels.deliver({
				...base,
				locale: '',
				to: [
					'bia@acme.com',
				],
			}),
		).rejects.toThrow(NotificationLocaleRequiredError)
		await expect(
			email.channels.deliver({
				...base,
				locale: 'en',
				to: [],
			}),
		).rejects.toThrow(NotificationRecipientRequiredError)
	})

	it('throws notifications.i18n_missing when no translations are wired', async () => {
		const email = setup()
		const service = new ChannelService({
			...runtimeOf(email.channels),
			i18n: () => undefined,
		})

		await expect(
			service.render(inviteEmail, inviteProperties, 'en'),
		).rejects.toThrow(NotificationI18nMissingError)
	})

	it('wraps a failing translator and a throwing template as notifications.render_failed', async () => {
		const email = setup({
			translator: () => {
				throw new TypeError('no namespace')
			},
		})

		await expect(
			email.channels.render(inviteEmail, inviteProperties, 'en'),
		).rejects.toMatchObject({
			cause: 'TypeError',
			code: 'notifications.render_failed',
			message: 'The message could not be rendered.',
		})

		const throwing = setup({
			translator: () =>
				(() => {
					throw new RangeError('bia@acme.com')
				}) as unknown as I18nTranslator,
		})

		await expect(
			throwing.channels.render(inviteEmail, inviteProperties, 'en'),
		).rejects.toMatchObject({
			cause: 'RangeError',
			code: 'notifications.render_failed',
			message: 'The message could not be rendered.',
		})
	})

	it('asks i18n for the strict t, in the resolved locale', async () => {
		const translator = vi.fn(fixtureTranslator)
		const email = setup({
			translator,
		})

		await email.channels.send(inviteEmail, inviteProperties, {
			identifier: 'fact-1',
			locale: 'pt-br',
			to: 'bia@acme.com',
		})

		expect(translator.mock.calls).toEqual([
			[
				'pt-BR',
				{
					strict: true,
				},
			],
		])
	})

	it('render returns subject, html and text without sending', async () => {
		const email = setup()

		const rendered = await email.channels.render(
			inviteEmail,
			inviteProperties,
			'en',
		)

		expect(rendered.subject).toBe('Invitation to Acme')
		expect(rendered.locale).toBe('en')
		expect(rendered.html).toMatch(/^<!DOCTYPE html/)
		expect(rendered.text).toContain('Ana invited you to the team.')
		expect(email.emails).toHaveLength(0)
	})

	it('closes the transport on shutdown only when the module owns it', async () => {
		const closeTransport = vi.fn()
		const runtime: NotificationsRuntime = {
			alertQueryRunner: () => undefined,
			alerts: createAlertRegistry([]),
			assertRecipientGroups: () => undefined,
			clock: () => new Date(),
			deliveryLeaseMilliseconds: 60_000,
			email: {
				from: 'a@acme.com',
				replyTo: [],
				transport: {
					name: 'x',
					send: async () => ({}),
				},
			},
			i18n: () => undefined,
			logger: {
				error: vi.fn(),
				info: vi.fn(),
				warn: vi.fn(),
			},
			pushTopicAudiences: {},
			recipientGroup: () => undefined,
			recipients: () => undefined,
			stores: () => {
				throw new Error('no stores in this test')
			},
			templates: createTemplateRegistry([]),
			topics: createTopicRegistry([]),
			whatsapp: {
				delivery: 'local',
				transport: {
					name: 'x',
					send: async () => ({}),
				},
			},
		}

		await new ChannelService(runtime).onApplicationShutdown()
		await new ChannelService({
			...runtime,
			closeTransports: closeTransport,
		}).onApplicationShutdown()

		expect(closeTransport).toHaveBeenCalledOnce()
	})
})

describe('properties the schema handles', () => {
	const amountEmail = defineEmail({
		id: 'billing.amount',
		properties: z.object({
			amount: z.string().transform(Number),
			note: z.string().default('none'),
		}),
		render: (_t, properties) => (
			<Html>
				<Text>
					{properties.amount + 1} {properties.note}
				</Text>
			</Html>
		),
		subject: (_t, properties) => `amount ${typeof properties.amount}`,
	})

	it('a refine that throws becomes notifications.properties_invalid with its name only', async () => {
		const throwing = defineEmail({
			id: 'iam.throwing',
			properties: z.object({
				code: z.string().refine((value) => {
					throw new RangeError(`bad ${value}`)
				}),
			}),
			render: () => <Html />,
			subject: () => 's',
		})
		const email = setup({
			templates: [
				throwing,
			],
		})
		let thrown: unknown

		try {
			await email.channels.send(
				throwing,
				{
					code: '482913',
				},
				{
					identifier: 'fact-1',
					locale: 'en',
					to: 'bia@acme.com',
				},
			)
		} catch (error) {
			thrown = error
		}

		expect(thrown).toBeInstanceOf(NotificationPropertiesInvalidError)
		expect(thrown).toMatchObject({
			cause: 'RangeError',
			paths: [],
		})
		// A property can be a secret, like this sign-in code: its value stays out.
		expect(JSON.stringify(thrown)).not.toContain('482913')
	})

	it('masks path keys that are not identifiers', async () => {
		const keyed = defineEmail({
			id: 'iam.keyed',
			properties: z.object({
				seats: z.record(z.string(), z.number()),
			}),
			render: () => <Html />,
			subject: () => 's',
		})
		const email = setup({
			templates: [
				keyed,
			],
		})

		await expect(async () =>
			email.channels.send(
				keyed,
				{
					seats: {
						'bia@acme.com': 'x' as unknown as number,
					},
				},
				{
					identifier: 'fact-1',
					locale: 'en',
					to: 'bia@acme.com',
				},
			),
		).rejects.toThrow(
			expect.objectContaining({
				paths: [
					'seats.*',
				],
			}),
		)
	})

	it.each([
		new Map(),
		new Date(),
		[],
	])(
		'rejects non-plain properties (%o) with a code, before sending',
		async (properties) => {
			const email = setup()

			await expect(async () =>
				email.channels.send(inviteEmail, properties as never, {
					identifier: 'fact-1',
					locale: 'en',
					to: 'bia@acme.com',
				}),
			).rejects.toThrow(NotificationPropertiesInvalidError)
		},
	)
})

describe('recipientDomains', () => {
	it('returns the distinct hostnames, lowercased', async () => {
		expect(
			recipientDomains([
				'ana@acme.com (Ana Silva)',
				'Bia <bia@Beta.io>',
				'"x@y" <carl@gamma.dev>',
				'no-at-sign',
				'dot@trailing.com.',
			]),
		).toEqual([
			'acme.com',
			'beta.io',
			'gamma.dev',
			'trailing.com',
		])
	})
})

/** The runtime a service was built on — to derive variants in a test. */
function runtimeOf(service: ChannelService): NotificationsRuntime {
	return (
		service as unknown as {
			_runtime: NotificationsRuntime
		}
	)._runtime
}
