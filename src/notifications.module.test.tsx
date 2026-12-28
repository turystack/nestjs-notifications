import { Global, Injectable, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ConfigService } from '@turystack/nestjs-config'
import { PublisherService } from '@turystack/nestjs-events/publisher'
import { PublisherTestingModule } from '@turystack/nestjs-events/testing'
import {
	I18nModule,
	I18nService,
	type I18nTranslator,
} from '@turystack/nestjs-i18n'
import { Html, Text } from 'react-email'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { NotificationRequested } from '@/notification.event.js'
import { NotificationHandler } from '@/notification.handler.js'
import { NotificationPipeline } from '@/notification.pipeline.js'
import { NotificationService } from '@/notification.service.js'
import {
	NotificationI18nMissingError,
	NotificationRenderError,
} from '@/notifications.errors.js'
import { NotificationsModule } from '@/notifications.module.js'
import type {
	NotificationI18n,
	NotificationsModuleOptions,
} from '@/notifications.types.js'
import {
	en,
	FixtureRecipients,
	fixtureTopics,
	fixtureTranslator,
	type InviteProperties,
	inviteEmail,
	ptBr,
} from '@/templates.fixture.js'

import { ChannelService } from '@/channel/channel.service.js'
import { defineEmail } from '@/email/email.define.js'
import type { EmailChannelOptions } from '@/email/email.types.js'
import { MemoryEmailTransport } from '@/email/transports/memory.transport.js'
import { defineNotificationRecipients } from '@/recipients/recipients.define.js'
import { defineTopic } from '@/topic/topic.define.js'

/** Stands in for `I18nService` from `@turystack/nestjs-i18n` — same contract. */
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
 * The module's options; the e-mail channel's keys (`from`, `replyTo`,
 * `transport`) may be given flat and land under `email`.
 */
function options(
	overrides: Partial<NotificationsModuleOptions> & EmailChannelOptions = {},
): NotificationsModuleOptions {
	const {
		from = 'Acme <no-reply@acme.com>',
		replyTo,
		transport = {
			custom: new MemoryEmailTransport(),
		},
		...rest
	} = overrides

	return {
		email: {
			from,
			...(replyTo && {
				replyTo,
			}),
			transport,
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

describe('NotificationsModule.forRoot', () => {
	it('publishes NotificationRequested through the app publisher', async () => {
		publish.mockClear()
		const app = await boot([
			FakePublisherModule,
			NotificationsModule.forRoot(options()),
		])

		app.get(NotificationService).send(inviteTopic, {
			identifier: 'fact-1',
			payload: inviteProperties,
			recipient_user_ids: [
				'usr_1',
			],
			workspace_id: 'wsp_1',
		})

		expect(publish).toHaveBeenCalledWith(NotificationRequested, {
			actor_user_id: null,
			fact_identifier: 'fact-1',
			identifier: `${inviteTopic.id}:fact-1`,
			organization_id: null,
			payload: inviteProperties,
			recipients: {
				contacts: [],
				kind: 'people',
				user_ids: [
					'usr_1',
				],
			},
			topic: inviteTopic.id,
			workspace_id: 'wsp_1',
		})
		await app.close()
	})

	it('publishes two topics of one fact under different identifiers, so the outbox keeps both', async () => {
		publish.mockClear()
		const reminderTopic = defineTopic({
			category: 'members',
			channels: {
				inApp: true,
			},
			id: 'iam.invitation_reminder',
			payload: z.object({}),
			recipients: 'listed',
		})
		const app = await boot([
			FakePublisherModule,
			NotificationsModule.forRoot({
				...options(),
				topics: [
					inviteTopic,
					reminderTopic,
				],
			}),
		])
		const service = app.get(NotificationService)

		service.send(inviteTopic, {
			identifier: 'fact-1',
			payload: inviteProperties,
			recipient_user_ids: [
				'usr_1',
			],
		})
		service.send(reminderTopic, {
			identifier: 'fact-1',
			payload: {},
			recipient_user_ids: [
				'usr_1',
			],
		})

		const identifiers = publish.mock.calls.map(
			([, request]) => request.identifier,
		)

		expect(new Set(identifiers).size).toBe(2)
		await app.close()
	})

	it('renders with the I18nService token it was given, looked up after boot', async () => {
		const transport = new MemoryEmailTransport()
		const app = await boot([
			FakeI18nModule,
			NotificationsModule.forRoot(
				options({
					replyTo: 'support@acme.com',
					transport: {
						custom: transport,
					},
				}),
			),
		])

		await app.get(ChannelService).send(inviteEmail, inviteProperties, {
			identifier: 'fact-1',
			locale: 'pt-BR',
			to: 'bia@acme.com',
		})

		expect(transport.sent[0]).toMatchObject({
			from: 'Acme <no-reply@acme.com>',
			locale: 'pt-BR',
			replyTo: [
				'support@acme.com',
			],
			subject: 'Convite para Acme',
		})
		await app.close()
	})

	it('boots without I18nModule — a process that only sends never renders', async () => {
		const app = await boot([
			FakePublisherModule,
			NotificationsModule.forRoot(options()),
		])
		const email = app.get(ChannelService)

		await expect(
			email.render(inviteEmail, inviteProperties, 'en'),
		).rejects.toThrow(NotificationI18nMissingError)
		await app.close()
	})

	it('throws notifications.i18n_missing when no i18n option is set', async () => {
		const app = await boot([
			FakeI18nModule,
			NotificationsModule.forRoot(
				options({
					i18n: undefined,
				}),
			),
		])

		await expect(
			app.get(ChannelService).render(inviteEmail, inviteProperties, 'en'),
		).rejects.toThrow(NotificationI18nMissingError)
		await app.close()
	})

	it('accepts a (config) => options factory', async () => {
		@Global()
		@Module({
			exports: [
				ConfigService,
			],
			providers: [
				{
					provide: ConfigService,
					useValue: {
						get: (key: string) =>
							key === 'EMAIL_FROM' ? 'Config <cfg@acme.com>' : undefined,
					},
				},
			],
		})
		class FakeConfigModule {}

		const transport = new MemoryEmailTransport()
		const app = await boot([
			FakeConfigModule,
			FakeI18nModule,
			NotificationsModule.forRoot((config) =>
				options({
					from: config.get('EMAIL_FROM' as never) as string,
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

		expect(transport.sent[0]?.from).toBe('Config <cfg@acme.com>')
		await app.close()
	})

	it('fails the boot for a factory without ConfigModule', async () => {
		await expect(
			boot([
				NotificationsModule.forRoot(() => options()),
			]),
		).rejects.toThrow(/requires ConfigModule/)
	})

	it('fails the boot for two templates with one id', async () => {
		const clone = {
			...inviteEmail,
		}

		await expect(
			boot([
				NotificationsModule.forRoot(
					options({
						recipients: FixtureRecipients,
						topics: [
							...inviteTopics,
							defineTopic({
								category: 'fixture',
								channels: {
									email: {
										template: clone,
									},
								},
								id: 'fixture.clone',
								payload: z.record(z.string(), z.unknown()),
								recipients: 'listed',
							}),
						],
					}),
				),
			]),
		).rejects.toThrow(/share the id 'iam.invite'/)
	})

	it('fails the boot for a second forRoot', async () => {
		@Module({
			imports: [
				NotificationsModule.forRoot(options()),
			],
		})
		class FeatureModule {}

		await expect(
			boot([
				NotificationsModule.forRoot(options()),
				FeatureModule,
			]),
		).rejects.toThrow(/registered 2 times/)
	})

	describe('a topic sending to a recipient group', () => {
		@Injectable()
		class ParticipantsResolver {
			resolve(): string[] {
				return []
			}
		}

		const participants = defineNotificationRecipients({
			id: 'event.participants',
			input: z.object({
				event_id: z.string(),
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

		const groupModule = () =>
			NotificationsModule.forRoot(
				options({
					topics: [
						eventChanged,
					],
				}),
			)

		it('boots without the resolver, and sends, in a process that only sends', async () => {
			publish.mockClear()
			const app = await boot([
				FakePublisherModule,
				groupModule(),
			])

			app.get(NotificationService).send(eventChanged, {
				identifier: 'evt_1',
				payload: {},
				recipients_input: {
					event_id: 'evt_1',
				},
			})

			expect(publish).toHaveBeenCalledWith(
				NotificationRequested,
				expect.objectContaining({
					recipients: {
						group: 'event.participants',
						input: {
							event_id: 'evt_1',
						},
						kind: 'group',
					},
				}),
			)
			await app.close()
		})

		it('fails the boot of a process that delivers in-process without the resolver', async () => {
			await expect(
				boot([
					PublisherTestingModule.register({
						project: 'acme',
					}),
					groupModule(),
				]),
			).rejects.toThrow(/recipient group 'event.participants'/)
		})

		it('fails the boot of a sender for two groups under one id', async () => {
			const clone = defineNotificationRecipients({
				id: participants.id,
				input: participants.input,
				resolve: ParticipantsResolver,
			})

			await expect(
				boot([
					FakePublisherModule,
					NotificationsModule.forRoot(
						options({
							topics: [
								eventChanged,
								defineTopic({
									category: 'event',
									channels: {
										inApp: true,
									},
									id: 'event.moved',
									payload: z.object({}),
									recipients: clone,
								}),
							],
						}),
					),
				]),
			).rejects.toThrow(/two recipient groups share the id/)
		})

		it('fails the worker’s boot when no module provides the group’s resolver, naming it', async () => {
			@Injectable()
			class SendNotificationHandler extends NotificationHandler {}

			@Module({
				providers: [
					SendNotificationHandler,
				],
			})
			class WorkerModule {}

			await expect(
				boot([
					WorkerModule,
					NotificationsModule.forRoot(
						options({
							topics: [
								eventChanged,
							],
						}),
					),
				]),
			).rejects.toThrow(
				/recipient group 'event.participants' \(ParticipantsResolver, sent by 'event.changed'\) has no resolver/,
			)
		})

		it('finds the resolver a domain module provides and runs it in the worker', async () => {
			const resolve = vi.fn(async () => [])

			@Module({
				providers: [
					{
						provide: ParticipantsResolver,
						useValue: {
							resolve,
						},
					},
				],
			})
			class EventModule {}

			const app = await boot([
				EventModule,
				NotificationsModule.forRoot(
					options({
						topics: [
							eventChanged,
						],
					}),
				),
			])

			await app.get(NotificationPipeline).process({
				identifier: 'evt_1',
				organization_id: 'org_1',
				payload: {},
				recipients: {
					group: 'event.participants',
					input: {
						event_id: 'evt_1',
					},
					kind: 'group',
				},
				topic: 'event.changed',
				workspace_id: null,
			})
			await app.get(NotificationPipeline).process({
				identifier: 'evt_2',
				payload: {},
				recipients: {
					group: 'event.participants',
					input: {
						event_id: 'evt_2',
					},
					kind: 'group',
				},
				topic: 'event.changed',
				workspace_id: null,
			})

			expect(resolve).toHaveBeenNthCalledWith(
				1,
				{
					event_id: 'evt_1',
				},
				{
					organization_id: 'org_1',
					workspace_id: null,
				},
			)
			expect(resolve).toHaveBeenCalledTimes(2)
			await app.close()
		})
	})

	it('fails the boot for a transport naming none or two kinds', async () => {
		await expect(
			boot([
				NotificationsModule.forRoot(
					options({
						transport: {} as never,
					}),
				),
			]),
		).rejects.toThrow(/exactly one of ses, smtp or custom — got none/)

		await expect(
			boot([
				NotificationsModule.forRoot(
					options({
						transport: {
							ses: {},
							smtp: {},
						} as never,
					}),
				),
			]),
		).rejects.toThrow(/got ses, smtp/)
	})

	it('fails the boot for an unknown transport key, and ignores undefined ones', async () => {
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

		const transport = new MemoryEmailTransport()
		const app = await boot([
			FakeI18nModule,
			NotificationsModule.forRoot(
				options({
					transport: {
						custom: transport,
						ses: undefined,
					} as never,
				}),
			),
		])

		await app.get(ChannelService).send(inviteEmail, inviteProperties, {
			identifier: 'fact-1',
			locale: 'en',
			to: 'bia@acme.com',
		})

		expect(transport.sent).toHaveLength(1)
		await app.close()
	})

	it('never closes a custom transport — the app owns it', async () => {
		const transport = Object.assign(new MemoryEmailTransport(), {
			close: vi.fn(),
		})
		const app = await boot([
			NotificationsModule.forRoot(
				options({
					transport: {
						custom: transport,
					},
				}),
			),
		])

		app.enableShutdownHooks()
		await app.close()

		expect(transport.close).not.toHaveBeenCalled()
	})

	it('builds the SES transport from options', async () => {
		const send = vi.fn(async () => ({
			MessageId: 'ses-1',
		}))
		const app = await boot([
			FakeI18nModule,
			NotificationsModule.forRoot(
				options({
					transport: {
						ses: {
							client: {
								send,
							},
							configurationSetName: 'transactional',
						},
					},
				}),
			),
		])

		const sent = await app
			.get(ChannelService)
			.send(inviteEmail, inviteProperties, {
				identifier: 'fact-1',
				locale: 'en',
				to: 'bia@acme.com',
			})

		expect(sent).toEqual({
			channel: 'email',
			locale: 'en',
			messageId: 'ses-1',
			template: 'iam.invite',
		})
		expect(send).toHaveBeenCalledOnce()
		await app.close()
	})

	it('builds the SMTP transport from options without connecting', async () => {
		const app = await boot([
			NotificationsModule.forRoot(
				options({
					transport: {
						smtp: {
							url: 'smtp://127.0.0.1:1',
						},
					},
				}),
			),
		])

		await app.close()
	})

	it('types t by the I18nRegistry of nestjs-i18n', () => {
		const t: Parameters<typeof inviteEmail.subject>[0] = fixtureTranslator(
			'en',
		) satisfies I18nTranslator

		expect(t('iam.emails.invite.cta')).toBe('Accept invite')
		// @ts-expect-error `orgName` is required
		expect(() => t('iam.emails.invite.subject')).not.toThrow()
	})
})

describe('NotificationsModule.forRoot with the real I18nModule', () => {
	/** A key no locale has — tsc would refuse it; a cast stands for drift. */
	const missingKey = defineEmail<InviteProperties>({
		id: 'iam.missing_key',
		render: (t) => (
			<Html>
				<Text>{t('iam.emails.invite.cta')}</Text>
			</Html>
		),
		subject: (t) => t('iam.emails.invite.title' as 'iam.emails.invite.cta'),
	})
	/** A param the message needs, left out. */
	const missingParam = defineEmail<InviteProperties>({
		id: 'iam.missing_param',
		render: (t) => (
			<Html>
				<Text>{t('iam.emails.invite.body', {} as never)}</Text>
			</Html>
		),
		subject: (t, properties) =>
			t('iam.emails.invite.subject', {
				orgName: properties.orgName,
			}),
	})

	async function bootReal(transport: MemoryEmailTransport) {
		return boot([
			I18nModule.forRoot({
				fallback: 'en',
				locales: [
					'en',
					'pt-BR',
				],
				messages: {
					en,
					'pt-BR': ptBr,
				},
			}),
			NotificationsModule.forRoot(
				options({
					i18n: I18nService,
					recipients: FixtureRecipients,
					topics: fixtureTopics([
						inviteEmail,
						missingKey,
						missingParam,
					]),
					transport: {
						custom: transport,
					},
				}),
			),
		])
	}

	it('sends the translated text', async () => {
		const transport = new MemoryEmailTransport()
		const app = await bootReal(transport)

		await app.get(ChannelService).send(inviteEmail, inviteProperties, {
			identifier: 'fact-1',
			locale: 'pt-br',
			to: 'bia@acme.com',
		})

		expect(transport.sent[0]?.subject).toBe('Convite para Acme')
		expect(transport.sent[0]?.text).toContain(
			'Ana convidou você para a equipe.',
		)
		await app.close()
	})

	it.each([
		[
			'a missing key',
			missingKey,
		],
		[
			'a missing param',
			missingParam,
		],
	])(
		'rejects send with notifications.render_failed for %s, sending nothing',
		async (_, template) => {
			const transport = new MemoryEmailTransport()
			const app = await bootReal(transport)
			const sending = app.get(ChannelService).send(template, inviteProperties, {
				identifier: 'fact-1',
				locale: 'pt-BR',
				to: 'bia@acme.com',
			})

			await expect(sending).rejects.toBeInstanceOf(NotificationRenderError)
			await expect(sending).rejects.toMatchObject({
				cause: 'I18nMessageFailedError',
				code: 'notifications.render_failed',
				message: 'The message could not be rendered.',
				metadata: undefined,
				template: template.id,
			})
			expect(transport.sent).toHaveLength(0)
			await app.close()
		},
	)
})
