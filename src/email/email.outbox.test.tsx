import { AsyncLocalStorage } from 'node:async_hooks'

import { Global, Injectable, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ConfigService } from '@turystack/nestjs-config'
import { PublisherService } from '@turystack/nestjs-events/publisher'
import type { I18nTranslator } from '@turystack/nestjs-i18n'
import { LoggerService } from '@turystack/nestjs-logger'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { NotificationRequested } from '@/notification.event.js'
import { NotificationService } from '@/notification.service.js'
import {
	EMAIL_HEADERS,
	NOTIFICATIONS_RUNTIME,
} from '@/notifications.constants.js'
import { NotificationTransportError } from '@/notifications.errors.js'
import { NotificationsModule } from '@/notifications.module.js'
import type { NotificationsRuntime } from '@/notifications.runtime.js'
import type {
	NotificationI18n,
	NotificationsModuleOptions,
} from '@/notifications.types.js'
import {
	FixtureRecipients,
	fixtureTopics,
	fixtureTranslator,
	inviteEmail,
} from '@/templates.fixture.js'
import { createNotificationsTestingModule } from '@/testing.js'

import { formatPrintedMessage } from '@/channel/channel.print.js'
import { ChannelService } from '@/channel/channel.service.js'
import { EmailOutbox } from '@/email/email.outbox.js'
import type {
	EmailChannelOptions,
	EmailHeadersContributor,
} from '@/email/email.types.js'
import { MemoryEmailTransport } from '@/email/transports/memory.transport.js'
import {
	createModuleTransport,
	MEMORY_SENDER,
	MEMORY_TRANSPORT_LIMIT,
} from '@/email/transports/transport.factory.js'

@Injectable()
class FakeI18nService implements NotificationI18n {
	resolve(locale?: string | null): string {
		return locale === 'pt-BR' ? 'pt-BR' : 'en'
	}

	async get(locale?: string | null): Promise<I18nTranslator> {
		return fixtureTranslator(locale ?? 'en')
	}
}

@Global()
@Module({
	exports: [
		FakeI18nService,
	],
	providers: [
		FakeI18nService,
	],
})
class FakeI18nModule {}

const publish = vi.fn()

@Global()
@Module({
	exports: [
		PublisherService,
	],
	providers: [
		{
			provide: PublisherService,
			useValue: {
				publish,
			},
		},
	],
})
class FakePublisherModule {}

const inviteProperties = {
	inviterName: 'Ana',
	orgName: 'Acme',
	url: 'https://app.acme.com/invite/1',
}

/** The fixture topic of the invitation e-mail — one object, as `send` requires. */
const inviteTopics = fixtureTopics([
	inviteEmail,
])
const inviteTopic = inviteTopics[0]!

/**
 * The module's options; the e-mail channel's keys (from, layout, replyTo,
 * transport) may be given flat and land under email.
 */
function options(
	overrides: Partial<NotificationsModuleOptions> & EmailChannelOptions = {},
): NotificationsModuleOptions {
	const { from, layout, replyTo, transport, ...rest } = overrides

	return {
		email: {
			from,
			...(layout && {
				layout,
			}),
			...(replyTo && {
				replyTo,
			}),
			...(transport && {
				transport,
			}),
		},
		i18n: FakeI18nService,
		recipients: FixtureRecipients,
		topics: inviteTopics,
		...rest,
	}
}

async function boot(imports: unknown[]) {
	const app = await Test.createTestingModule({
		imports: imports as never[],
	}).compile()

	await app.init()

	return app
}

/** The run id a request carries — what nestjs-testing reads from its context. */
const runContext = new AsyncLocalStorage<string>()

/** A lib's provider of `EMAIL_HEADERS`, in a module that is not global. */
function headersModule(contributor: EmailHeadersContributor) {
	@Module({
		providers: [
			{
				provide: EMAIL_HEADERS,
				useValue: contributor,
			},
		],
	})
	class TestRunHeadersModule {}

	return TestRunHeadersModule
}

afterEach(() => {
	vi.restoreAllMocks()
	publish.mockClear()
})

describe('NotificationsModule.forRoot without a sender address', () => {
	it.each([
		[
			'unset',
			undefined,
		],
		[
			'blank',
			'  ',
		],
	])(
		'renders into memory when from is %s, and the outbox reads it',
		async (_, from) => {
			const warn = vi.spyOn(LoggerService.prototype, 'warn')
			const app = await boot([
				FakeI18nModule,
				NotificationsModule.forRoot(
					options({
						from,
					}),
				),
			])
			const outbox = app.get(EmailOutbox)

			await app.get(ChannelService).send(inviteEmail, inviteProperties, {
				headers: {
					'X-Entity-Ref-ID': 'invite-1',
				},
				identifier: 'fact-1',
				locale: 'pt-BR',
				to: 'Bia <bia@acme.com>',
			})

			expect(outbox.isInMemory).toBe(true)
			expect(outbox.messages()).toEqual([
				expect.objectContaining({
					from: MEMORY_SENDER,
					headers: {
						'X-Entity-Ref-ID': 'invite-1',
					},
					locale: 'pt-BR',
					messageId: 'memory-1',
					subject: 'Convite para Acme',
					template: 'iam.invite',
					to: [
						'Bia <bia@acme.com>',
					],
				}),
			])
			expect(outbox.messages()[0]?.html).toContain('Aceitar convite')
			expect(outbox.messages()[0]?.text).toContain(
				'Ana convidou você para a equipe.',
			)
			expect(warn).toHaveBeenCalledWith(
				'email not delivered, kept in memory: this process delivers e-mail and has no sender address (from, EMAIL_FROM)',
			)
			await app.close()
		},
	)

	it('says nothing in an app that only sends, and warns once on the first message it keeps', async () => {
		const warn = vi.spyOn(LoggerService.prototype, 'warn')
		const app = await boot([
			FakeI18nModule,
			FakePublisherModule,
			NotificationsModule.forRoot(options()),
		])
		const service = app.get(ChannelService)
		const sendOptions = {
			identifier: 'fact-1',
			locale: 'en',
			to: 'bia@acme.com',
		}

		app.get(NotificationService).send(inviteTopic, {
			identifier: 'fact-1',
			payload: inviteProperties,
			recipient_contacts: [
				{
					email: 'bia@acme.com',
					locale: 'en',
				},
			],
		})

		expect(publish).toHaveBeenCalledTimes(1)
		expect(warn).not.toHaveBeenCalled()

		await service.send(inviteEmail, inviteProperties, sendOptions)
		await service.send(inviteEmail, inviteProperties, sendOptions)

		const notDelivered = warn.mock.calls.filter(([message]) =>
			String(message).startsWith('email not delivered'),
		)

		expect(notDelivered).toHaveLength(1)
		await app.close()
	})

	it('picks memory from a factory that reads an unset EMAIL_FROM, never building SES', async () => {
		const send = vi.fn()

		@Global()
		@Module({
			exports: [
				ConfigService,
			],
			providers: [
				{
					provide: ConfigService,
					useValue: {
						get: () => undefined,
					},
				},
			],
		})
		class EmptyConfigModule {}

		const app = await boot([
			EmptyConfigModule,
			FakeI18nModule,
			NotificationsModule.forRoot((config) =>
				options({
					from: config.get('EMAIL_FROM' as never) as string | undefined,
					transport: {
						ses: {
							client: {
								send,
							},
						},
					},
				}),
			),
		])

		await app.get(ChannelService).send(inviteEmail, inviteProperties, {
			identifier: 'fact-1',
			locale: 'en',
			to: 'bia@acme.com',
		})

		expect(app.get(EmailOutbox).messagesTo('bia@acme.com')).toHaveLength(1)
		expect(send).not.toHaveBeenCalled()
		await app.close()
	})

	it('still checks the transport options, so a typo fails the local boot', async () => {
		await expect(
			boot([
				NotificationsModule.forRoot(
					options({
						transport: {
							sess: {},
						} as never,
					}),
				),
			]),
		).rejects.toThrow(/unknown key\(s\) sess/)
	})

	it('uses the call’s from over the placeholder sender', async () => {
		const app = await boot([
			FakeI18nModule,
			NotificationsModule.forRoot(options()),
		])

		await app.get(ChannelService).send(inviteEmail, inviteProperties, {
			from: 'Acme <billing@acme.com>',
			identifier: 'fact-1',
			locale: 'en',
			to: 'bia@acme.com',
		})

		expect(app.get(EmailOutbox).messages()[0]?.from).toBe(
			'Acme <billing@acme.com>',
		)
		await app.close()
	})
})

describe('NotificationsModule.forRoot printInMemoryMessages', () => {
	/** The blocks written to stdout — the Nest logger writes there too. */
	function printedBlocks() {
		const write = vi
			.spyOn(process.stdout, 'write')
			.mockImplementation(() => true)

		return () =>
			write.mock.calls
				.map(([chunk]) => String(chunk))
				.filter((chunk) => chunk.startsWith('┌ email kept in memory'))
	}

	async function sendInvite(
		overrides: Partial<NotificationsModuleOptions> & EmailChannelOptions,
	) {
		const app = await boot([
			FakeI18nModule,
			NotificationsModule.forRoot(options(overrides)),
		])

		await app.get(ChannelService).send(inviteEmail, inviteProperties, {
			identifier: 'fact-1',
			locale: 'en',
			to: 'Bia <bia@acme.com>',
		})
		await app.close()
	}

	it('prints each request kept in memory as one block: template, recipient, locale, properties', async () => {
		const printed = printedBlocks()

		await sendInvite({
			printInMemoryMessages: true,
		})

		expect(printed()).toEqual([
			[
				'┌ email kept in memory · iam.invite · en · memory-1',
				'│ To: Bia <bia@acme.com>',
				'│ inviterName: Ana',
				'│ orgName: Acme',
				'│ url: https://app.acme.com/invite/1',
				'└',
				'',
			].join('\n'),
		])
	})

	it('prints nothing by default', async () => {
		const printed = printedBlocks()

		await sendInvite({})

		expect(printed()).toEqual([])
	})

	it('prints nothing with a sender address, where nothing is kept', async () => {
		const printed = printedBlocks()
		const transport = new MemoryEmailTransport()

		await sendInvite({
			from: 'Acme <no-reply@acme.com>',
			printInMemoryMessages: true,
			transport: {
				custom: transport,
			},
		})

		expect(transport.sent).toHaveLength(1)
		expect(printed()).toEqual([])
	})
})

describe('formatPrintedMessage', () => {
	it('lists cc and bcc when present, and a property that is not a string as JSON', () => {
		expect(
			formatPrintedMessage({
				bcc: [
					'audit@acme.com',
				],
				cc: [
					'ops@acme.com',
				],
				channel: 'email',
				locale: 'pt-BR',
				messageId: 'memory-7',
				properties: {
					code: '482913',
					expires_in_minutes: 10,
					names: [
						'Ana',
					],
				},
				template: 'iam.code',
				to: [
					'ana@acme.com',
					'bia@acme.com',
				],
			}),
		).toBe(
			[
				'┌ email kept in memory · iam.code · pt-BR · memory-7',
				'│ To: ana@acme.com, bia@acme.com',
				'│ Cc: ops@acme.com',
				'│ Bcc: audit@acme.com',
				'│ code: 482913',
				'│ expires_in_minutes: 10',
				'│ names: ["Ana"]',
				'└',
				'',
			].join('\n'),
		)
	})

	it('prints properties that are not an object on one line', () => {
		expect(
			formatPrintedMessage({
				bcc: [],
				cc: [],
				channel: 'email',
				locale: 'en',
				properties: null,
				template: 'iam.code',
				to: [
					'ana@acme.com',
				],
			}),
		).toBe(
			'┌ email kept in memory · iam.code · en\n│ To: ana@acme.com\n│ properties: null\n└\n',
		)
	})
})

describe('NotificationsModule.forRoot with a sender address', () => {
	it('defaults the transport to SES and keeps nothing in memory', async () => {
		const warn = vi.spyOn(LoggerService.prototype, 'warn')
		const app = await boot([
			NotificationsModule.forRoot(
				options({
					from: 'Acme <no-reply@acme.com>',
				}),
			),
		])
		const runtime = app.get<NotificationsRuntime>(NOTIFICATIONS_RUNTIME)
		const outbox = app.get(EmailOutbox)
		const listener = vi.fn()

		expect(runtime.email.transport.name).toBe('ses')
		expect(runtime.email.from).toBe('Acme <no-reply@acme.com>')
		expect(outbox.isInMemory).toBe(false)
		expect(outbox.messages()).toEqual([])
		expect(outbox.messagesTo('bia@acme.com')).toEqual([])
		outbox.subscribe(listener)()
		outbox.clear()
		expect(listener).not.toHaveBeenCalled()
		expect(warn).not.toHaveBeenCalled()
		await app.close()
	})

	it('reads a MemoryEmailTransport the app passed as custom', async () => {
		const transport = new MemoryEmailTransport()
		const app = await boot([
			FakeI18nModule,
			NotificationsModule.forRoot(
				options({
					from: 'Acme <no-reply@acme.com>',
					transport: {
						custom: transport,
					},
				}),
			),
		])

		await app.get(ChannelService).send(inviteEmail, inviteProperties, {
			identifier: 'fact-1',
			locale: 'en',
			to: 'bia@acme.com',
		})

		expect(app.get(EmailOutbox).isInMemory).toBe(true)
		expect(app.get(EmailOutbox).messages()).toEqual(transport.sent)
		await app.close()
	})
})

describe('EmailOutbox', () => {
	async function bootOutbox() {
		const app = await boot([
			FakeI18nModule,
			NotificationsModule.forRoot(options()),
		])
		const email = app.get(ChannelService)
		const send = (to: string, extra: Record<string, string> = {}) =>
			email.send(inviteEmail, inviteProperties, {
				identifier: 'fact-1',
				locale: 'en',
				to,
				...extra,
			})

		return {
			app,
			outbox: app.get(EmailOutbox),
			send,
		}
	}

	it('finds an address in to, cc or bcc, by mailbox, oldest first', async () => {
		const { app, outbox, send } = await bootOutbox()

		await send('Ana <ANA@acme.com>')
		await send('bia@acme.com', {
			cc: ' ana@acme.com ',
		})
		await send('carla@acme.com', {
			bcc: 'Ana Silva <ana@Acme.com>',
		})
		await send('dora@acme.com')

		expect(
			outbox
				.messagesTo(' Ana <ana@acme.COM>')
				.map(({ messageId }) => messageId),
		).toEqual([
			'memory-1',
			'memory-2',
			'memory-3',
		])
		expect(outbox.messagesTo('ana@acme.co')).toEqual([])
		await app.close()
	})

	it('returns a copy, and clear forgets what was kept', async () => {
		const { app, outbox, send } = await bootOutbox()

		await send('ana@acme.com')
		outbox.messages().length = 0

		expect(outbox.messages()).toHaveLength(1)
		outbox.clear()
		expect(outbox.messages()).toEqual([])
		await send('ana@acme.com')
		expect(outbox.messages()[0]?.messageId).toBe('memory-2')
		await app.close()
	})

	it('calls a subscriber with each message before the send resolves, until stopped', async () => {
		const { app, outbox, send } = await bootOutbox()
		const seen: string[] = []
		const stop = outbox.subscribe(async (message) => {
			// A macrotask: done only if the send awaited the listener.
			await new Promise((resolve) => setTimeout(resolve, 20))
			seen.push(`${message.messageId} ${message.subject}`)
		})

		await send('ana@acme.com')
		expect(seen).toEqual([
			'memory-1 Invitation to Acme',
		])
		stop()
		await send('ana@acme.com')
		expect(seen).toHaveLength(1)
		await app.close()
	})

	it('fails the send with email.transport_failed when a subscriber throws', async () => {
		const { app, outbox, send } = await bootOutbox()

		outbox.subscribe(() => {
			throw new Error('store down')
		})

		await expect(send('ana@acme.com')).rejects.toBeInstanceOf(
			NotificationTransportError,
		)
		await app.close()
	})

	it('is provided by the testing module, over its in-memory transport', async () => {
		const email = createNotificationsTestingModule({
			templates: [
				inviteEmail,
			],
		})
		const app = await boot([
			email.module,
		])

		await email.channels.send(inviteEmail, inviteProperties, {
			identifier: 'fact-1',
			locale: 'en',
			to: 'ana@acme.com',
		})

		expect(app.get(EmailOutbox).messagesTo('ana@acme.com')).toEqual(
			email.emails,
		)
		await app.close()
	})
})

describe('MemoryEmailTransport limit', () => {
	const message = {
		bcc: [],
		cc: [],
		from: 'a@acme.com',
		headers: {},
		html: '<p>x</p>',
		locale: 'en',
		replyTo: [],
		subject: 'x',
		template: 'iam.invite',
		text: 'x',
		to: [
			'b@acme.com',
		],
	}

	it('forgets the oldest past the limit, never reusing an id', async () => {
		const transport = new MemoryEmailTransport({
			limit: 2,
		})

		for (let index = 0; index < 3; index += 1) {
			await transport.send(message)
		}

		expect(transport.sent.map(({ messageId }) => messageId)).toEqual([
			'memory-2',
			'memory-3',
		])
	})

	it.each([
		0,
		-1,
		1.5,
	])('rejects a limit of %s', (limit) => {
		expect(
			() =>
				new MemoryEmailTransport({
					limit,
				}),
		).toThrow(/positive integer/)
	})

	it(`bounds the forRoot transport at ${MEMORY_TRANSPORT_LIMIT} messages`, async () => {
		const { transport } = await createModuleTransport(undefined, undefined)

		for (let index = 0; index <= MEMORY_TRANSPORT_LIMIT; index += 1) {
			await transport.send(message)
		}

		const { sent } = transport as MemoryEmailTransport

		expect(sent).toHaveLength(MEMORY_TRANSPORT_LIMIT)
		expect(sent[0]?.messageId).toBe('memory-2')
	})
})

describe('EMAIL_HEADERS', () => {
	it('adds the contributor’s headers to send and send, read in the caller’s context', async () => {
		const contributor = vi.fn<EmailHeadersContributor>(() => {
			const run = runContext.getStore()
			const headers: Record<string, string> = run
				? {
						'X-Test-Run': run,
					}
				: {}

			return headers
		})
		const app = await boot([
			FakePublisherModule,
			FakeI18nModule,
			headersModule(contributor),
			NotificationsModule.forRoot(options()),
		])
		const email = app.get(ChannelService)

		runContext.run('run-1', () => {
			app.get(NotificationService).send(inviteTopic, {
				identifier: 'fact-1',
				payload: inviteProperties,
				recipient_contacts: [
					{
						email: 'ana@acme.com',
						locale: 'pt-BR',
					},
				],
			})
		})
		await runContext.run('run-2', () =>
			email.send(inviteEmail, inviteProperties, {
				identifier: 'fact-1',
				locale: 'en',
				to: 'ana@acme.com',
			}),
		)
		await email.send(inviteEmail, inviteProperties, {
			identifier: 'fact-1',
			locale: 'en',
			to: 'dora@acme.com',
		})

		// On `send`, in the caller's context: the contacts' addresses only.
		expect(contributor).toHaveBeenNthCalledWith(1, {
			bcc: [],
			cc: [],
			locale: 'pt-BR',
			properties: inviteProperties,
			template: 'iam.invite',
			to: [
				'ana@acme.com',
			],
		})
		expect(publish).toHaveBeenCalledWith(
			NotificationRequested,
			expect.objectContaining({
				email_headers: {
					'X-Test-Run': 'run-1',
				},
			}),
		)
		expect(
			app
				.get(EmailOutbox)
				.messages()
				.map(({ headers }) => headers),
		).toEqual([
			{
				'X-Test-Run': 'run-2',
			},
			{},
		])
		await app.close()
	})

	it('lets the call’s headers win on a shared name', async () => {
		const app = await boot([
			FakeI18nModule,
			headersModule(() => ({
				'X-Shared': 'contributor',
				'X-Test-Run': 'run-1',
			})),
			NotificationsModule.forRoot(options()),
		])

		await app.get(ChannelService).send(inviteEmail, inviteProperties, {
			headers: {
				'X-Shared': 'call',
			},
			identifier: 'fact-1',
			locale: 'en',
			to: 'ana@acme.com',
		})

		expect(app.get(EmailOutbox).messages()[0]?.headers).toEqual({
			'X-Shared': 'call',
			'X-Test-Run': 'run-1',
		})
		await app.close()
	})

	it('checks the contributor’s headers like a call’s, sending nothing', async () => {
		const app = await boot([
			FakeI18nModule,
			headersModule(() => ({
				'X-Test-Run': 'run-1\r\nBcc: eve@evil.com',
			})),
			NotificationsModule.forRoot(options()),
		])

		await expect(
			app.get(ChannelService).send(inviteEmail, inviteProperties, {
				identifier: 'fact-1',
				locale: 'en',
				to: 'ana@acme.com',
			}),
		).rejects.toThrow(/header 'X-Test-Run' must be printable ASCII/)
		expect(app.get(EmailOutbox).messages()).toEqual([])
		await app.close()
	})

	it('sends only the call’s headers when no module provides it', async () => {
		const app = await boot([
			FakeI18nModule,
			NotificationsModule.forRoot(options()),
		])

		await app.get(ChannelService).send(inviteEmail, inviteProperties, {
			headers: {
				'X-Entity-Ref-ID': 'invite-1',
			},
			identifier: 'fact-1',
			locale: 'en',
			to: 'ana@acme.com',
		})

		expect(app.get(EmailOutbox).messages()[0]?.headers).toEqual({
			'X-Entity-Ref-ID': 'invite-1',
		})
		await app.close()
	})

	it('is the testing module’s headers option, on send and on delivery', async () => {
		const seen: string[][] = []
		const email = createNotificationsTestingModule({
			headers: ({ to }) => {
				seen.push([
					...to,
				])

				return {
					'X-Recipients': String(to.length),
				}
			},
			topics: inviteTopics,
		})

		email.service.send(inviteTopic, {
			identifier: 'fact-1',
			payload: inviteProperties,
			recipient_contacts: [
				{
					email: 'ana@acme.com',
					locale: 'en',
				},
			],
		})
		await email.flush()

		expect(seen).toEqual([
			[
				'ana@acme.com',
			],
			[
				'ana@acme.com',
			],
		])
		expect(email.emails[0]?.headers).toEqual({
			'X-Recipients': '1',
		})
	})
})
