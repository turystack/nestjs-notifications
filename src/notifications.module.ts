import { type DynamicModule, Module, type Provider } from '@nestjs/common'
import { ModuleRef, ModulesContainer } from '@nestjs/core'
import { ConfigService } from '@turystack/nestjs-config'
import { PublisherService } from '@turystack/nestjs-events/publisher'
import {
	getHttpClientToken,
	type HttpClient,
	HttpModule,
} from '@turystack/nestjs-http'
import { LoggerService } from '@turystack/nestjs-logger'

import { NotificationRequested } from '@/notification.event.js'
import { NotificationLocalReceiver } from '@/notification.local-receiver.js'
import { NotificationPipeline } from '@/notification.pipeline.js'
import { requestPublisher } from '@/notification.publish.js'
import { NotificationService } from '@/notification.service.js'
import {
	EMAIL_HEADERS,
	NOTIFICATION_ALERT_QUERY_RUNNER,
	NOTIFICATION_DELIVERY_STORE,
	NOTIFICATION_INBOX_STORE,
	NOTIFICATION_PREFERENCE_STORE,
	NOTIFICATION_PUSH_DEVICE_STORE,
	NOTIFICATION_PUSH_SENDER,
	NOTIFICATION_REALTIME_PUBLISHER,
	NOTIFICATIONS_REGISTRATION,
	NOTIFICATIONS_RUNTIME,
	WHATSAPP_METADATA,
} from '@/notifications.constants.js'
import {
	assertRegisteredOnce,
	lookup,
	lookupOnce,
} from '@/notifications.registration.js'
import type {
	NotificationStores,
	NotificationsRuntime,
} from '@/notifications.runtime.js'
import type {
	NotificationI18n,
	NotificationsModuleOptions,
} from '@/notifications.types.js'

import type { NotificationAlertQueryRunner } from '@/alert/alert.query-runner.js'
import { createAlertRegistry } from '@/alert/alert.registry.js'
import { NotificationAlertService } from '@/alert/notification-alert.service.js'
import { type PrintedMessage, printMessage } from '@/channel/channel.print.js'
import { ChannelService } from '@/channel/channel.service.js'
import { createTemplateRegistry } from '@/channel/template.registry.js'
import { MemoryNotificationDeliveryStore } from '@/delivery/memory.delivery.store.js'
import { toAddressList } from '@/email/email.address.js'
import { assertEmailLayout } from '@/email/email.layout.js'
import { EmailOutbox } from '@/email/email.outbox.js'
import type { EmailHeadersContributor } from '@/email/email.types.js'
import { MemoryEmailTransport } from '@/email/transports/memory.transport.js'
import { createModuleTransport } from '@/email/transports/transport.factory.js'
import { MemoryNotificationInboxStore } from '@/inbox/memory.inbox.store.js'
import { NotificationInboxService } from '@/inbox/notification-inbox.service.js'
import { MemoryNotificationPreferenceStore } from '@/preference/memory.preference.store.js'
import { NotificationPreferenceService } from '@/preference/notification-preference.service.js'
import { MemoryNotificationPushDeviceStore } from '@/push/memory.push-device.store.js'
import { MemoryNotificationPushSender } from '@/push/memory.push-sender.js'
import { NotificationPushDeviceService } from '@/push/notification-push-device.service.js'
import { createPushSender } from '@/push/platform.push-sender.js'
import type { NotificationPushSender } from '@/push/push.types.js'
import { MemoryNotificationRealtimePublisher } from '@/realtime/memory.realtime.publisher.js'
import { createRealtimePublisher } from '@/realtime/realtime.factory.js'
import type { NotificationRealtimePublisher } from '@/realtime/realtime.publisher.js'
import { RealtimeService } from '@/realtime/realtime.service.js'
import type {
	AnyNotificationRecipientGroup,
	NotificationRecipientsResolver,
} from '@/recipients/recipients.define.js'
import type { NotificationRecipientsPort } from '@/recipients/recipients.types.js'
import {
	assertRecipientGroups,
	createTopicRegistry,
} from '@/topic/topic.registry.js'
import {
	WHATSAPP_KAPSO_HTTP_CLIENT,
	WHATSAPP_KAPSO_HTTP_CLIENT_OPTIONS,
} from '@/whatsapp/transports/kapso.transport.js'
import { MemoryWhatsAppTransport } from '@/whatsapp/transports/memory.transport.js'
import {
	WHATSAPP_HTTP_CLIENT,
	WHATSAPP_HTTP_CLIENT_OPTIONS,
} from '@/whatsapp/transports/meta.transport.js'
import { createWhatsAppTransport } from '@/whatsapp/transports/transport.factory.js'
import {
	EmulatorWhatsAppMailbox,
	resolveWhatsAppEmulator,
} from '@/whatsapp/whatsapp.emulator-mailbox.js'
import { WhatsAppOutbox } from '@/whatsapp/whatsapp.outbox.js'
import { resolveWhatsAppTemplates } from '@/whatsapp/whatsapp.settings.js'
import type { WhatsAppMetadataContributor } from '@/whatsapp/whatsapp.types.js'

/** Options as a plain object, or a factory that reads `ConfigService`. */
export type NotificationsOptionsInput =
	| NotificationsModuleOptions
	| ((config: ConfigService) => NotificationsModuleOptions)

/**
 * How long a worker holds a delivery it claimed: past the slowest send
 * (the WhatsApp client's 3 attempts of 10 s), inside a queue's visibility.
 */
const DELIVERY_LEASE_MILLISECONDS = 60_000

/** Numbers each `forRoot` call — see `NOTIFICATIONS_REGISTRATION`. */
let registrations = 0

/** The modules of the `whatsapp_meta` and `whatsapp_kapso` clients, built on the first `forRoot`. */
let whatsAppHttpModules: DynamicModule[] | undefined

@Module({})
export class NotificationsModule {
	/**
	 * Registers `NotificationService`, the worker's pipeline (behind
	 * `NotificationHandler`), `EmailOutbox` and `WhatsAppOutbox` globally.
	 * Register it once per app, with the same topics in the API (which
	 * `send`s) and in the workers (which deliver): extract the call into a
	 * module both import. The topics' e-mail and WhatsApp templates are
	 * registered with them.
	 *
	 * The inbox, deliveries, preferences and push devices are each the
	 * provider the app registers under its token (`NOTIFICATION_INBOX_STORE`…,
	 * `NotificationsPostgresqlModule` of `/postgresql`) or, without one, the
	 * lib's in-memory one — said in one warning on first use. The push
	 * sender and the realtime publisher are the provider under their token,
	 * else what `push` (`PUSH_DELIVERY=live`: APNs and FCM) and `realtime`
	 * (an AppSync Events endpoint) build at boot, else the local outboxes.
	 * `recipients` is the app's adapter, looked up by the worker on first
	 * use.
	 *
	 * E-mail: the sender address picks where messages go — with
	 * `email.from`, the `email.transport` (SES by default); without it
	 * (`EMAIL_FROM` unset), the in-memory transport, read through
	 * `EmailOutbox`.
	 *
	 * WhatsApp: `whatsapp.delivery` (`WHATSAPP_DELIVERY`) picks it — `local`,
	 * the default, keeps every message in the local inbox (`WhatsAppOutbox`)
	 * and never calls Meta; `meta` sends through the Cloud API, on the
	 * `whatsapp_meta` client the module registers with
	 * `HttpModule.forFeature` (`@turystack/nestjs-http`): 10 s per attempt,
	 * `POST` retried up to 3 attempts, the circuit on. Each
	 * template's name and languages are resolved here, once:
	 * `whatsapp.templates[id]`, then the variables its `env` names (read
	 * through `ConfigService`, so the app's config schema declares them),
	 * then what its definition writes. With `meta`, a template left without
	 * a name — or with its `env.languages` variable empty — fails the boot
	 * naming the variable; with `local`, the id stands in for the name.
	 *
	 * Either kept in memory, the first message the process keeps logs one
	 * warning (never the boot, so an app that only sends says nothing);
	 * with `printInMemoryMessages`, each one kept is also printed to stdout.
	 *
	 * Options accept a plain object or a `(config) => options` factory that
	 * receives the `ConfigService` from `@turystack/nestjs-config` at boot.
	 * The transports are built at boot, so a missing `@aws-sdk/client-sesv2`
	 * or `nodemailer`, `meta` delivery without its phone number id and
	 * token, two templates of one channel with one id and a second `forRoot`
	 * in the same app fail the boot, as do two topics with one id, two
	 * recipient groups with one id, a topic whose recipient group's resolver
	 * no module provides — only where notifications are delivered: the
	 * process with the `NotificationHandler`, or a publisher that delivers
	 * in-process (checked on `onApplicationBootstrap`) —, two
	 * alerts or two alert sources with one id, an alert in two sources, and
	 * alert sources without a query runner (`NotificationsPostgresqlModule`).
	 *
	 * `send` publishes through the app's `PublisherService`
	 * (`PublisherModule` in the API, `WorkersModule` in the workers); without
	 * one, it throws `notifications.publisher_missing`.
	 */
	static forRoot(options: NotificationsOptionsInput): DynamicModule {
		const module = NotificationsModule.fromRuntime({
			inject: [
				ModuleRef,
				ModulesContainer,
				{
					optional: true,
					token: ConfigService,
				},
				{
					optional: true,
					token: PublisherService,
				},
				{
					optional: true,
					token: getHttpClientToken(WHATSAPP_HTTP_CLIENT),
				},
				{
					optional: true,
					token: getHttpClientToken(WHATSAPP_KAPSO_HTTP_CLIENT),
				},
			],
			provide: NOTIFICATIONS_RUNTIME,
			useFactory: async (
				ref: ModuleRef,
				modules: ModulesContainer,
				config?: ConfigService,
				publisher?: PublisherService,
				metaHttp?: HttpClient,
				kapsoHttp?: HttpClient,
			): Promise<NotificationsRuntime> => {
				assertRegisteredOnce(modules)

				const resolved = NotificationsModule._resolveOptions(options, config)
				const email = resolved.email ?? {}

				if (email.layout) {
					assertEmailLayout(email.layout)
				}

				const topics = createTopicRegistry(resolved.topics)
				const alerts = createAlertRegistry(resolved.alertSources)
				const templates = topics.templates()
				const registry = createTemplateRegistry(templates)
				const whatsApp = createWhatsAppTransport(
					resolved.whatsapp,
					resolved.whatsapp?.delivery === 'kapso' ? kapsoHttp : metaHttp,
				)
				const whatsAppTemplates = resolveWhatsAppTemplates({
					delivery: whatsApp.delivery,
					...(config && {
						read: (variable: string) =>
							(
								config as unknown as {
									get(key: string): unknown
								}
							).get(variable),
					}),
					...(resolved.whatsapp?.templates && {
						settings: resolved.whatsapp.templates,
					}),
					templates,
				})
				const emailTransport = await createModuleTransport(
					email.from,
					email.transport,
				)
				// Built at boot, so a key it cannot use fails the boot, not the
				// first push.
				const pushSender = createPushSender(resolved.push)
				const realtimePublisher = createRealtimePublisher(resolved.realtime)
				const logger = new LoggerService('Notifications')
				let i18n: NotificationI18n | undefined
				let recipients: NotificationRecipientsPort | undefined
				let stores: NotificationStores | undefined

				// Said when it happens, never at boot: an app that only `send`s
				// (the API) hands every request to the bus and delivers nothing, so
				// a missing sender there is no news. The process that delivers (a
				// worker, a script that `send`s) says it on its first message.
				if (
					emailTransport.isInMemory &&
					emailTransport.transport instanceof MemoryEmailTransport
				) {
					const stop = emailTransport.transport.subscribe(() => {
						stop()
						logger.warn(
							'email not delivered, kept in memory: this process delivers e-mail and has no sender address (from, EMAIL_FROM)',
						)
					})
				}

				// The local inbox the module built (never a transport passed in):
				// on a local emulator, each message is also filed on its SES, where
				// the e-mail worker's messages are — one mailbox for the machine.
				const emulator =
					whatsApp.transport instanceof MemoryWhatsAppTransport &&
					!resolved.whatsapp?.transport
						? resolveWhatsAppEmulator(resolved.whatsapp?.emulator)
						: undefined
				const mailbox = emulator
					? await EmulatorWhatsAppMailbox.create(emulator)
					: undefined

				if (whatsApp.transport instanceof MemoryWhatsAppTransport) {
					if (mailbox) {
						whatsApp.transport.subscribe((message) => mailbox.file(message))
					}

					const stop = whatsApp.transport.subscribe(() => {
						stop()
						logger.warn(
							mailbox
								? `whatsapp not delivered, kept in the local inbox and filed on the emulator's SES at ${mailbox.endpoint}: WHATSAPP_DELIVERY is local, Meta is never called`
								: 'whatsapp not delivered, kept in the local inbox: WHATSAPP_DELIVERY is local, Meta is never called',
						)
					})
				}

				const printDelivered = (message: PrintedMessage): void => {
					const inMemory =
						message.channel === 'whatsapp'
							? whatsApp.isInMemory
							: emailTransport.isInMemory

					if (inMemory) {
						printMessage(message)
					}
				}

				let alertQueryRunner: NotificationAlertQueryRunner | undefined
				const resolvers = new Map<
					AnyNotificationRecipientGroup,
					NotificationRecipientsResolver
				>()
				// Each group's resolver is a provider of the domain's module, found
				// across the app once it exists.
				const recipientGroup = (
					group: AnyNotificationRecipientGroup,
				): NotificationRecipientsResolver | undefined => {
					let resolver = resolvers.get(group)

					if (!resolver) {
						resolver = lookup(ref, group.resolve)

						if (resolver) {
							resolvers.set(group, resolver)
						}
					}

					return resolver
				}

				return {
					// Looked up on first use, like the stores: the provider lives in
					// the app's database module.
					alertQueryRunner: () => {
						alertQueryRunner ??= lookup(ref, NOTIFICATION_ALERT_QUERY_RUNNER)

						return alertQueryRunner
					},
					alerts,
					assertRecipientGroups: () =>
						assertRecipientGroups(topics, recipientGroup),
					clock: () => new Date(),
					closeTransports: async () => {
						// A transport the module built; a custom one is the app's.
						if (emailTransport.owned) {
							await emailTransport.transport.close?.()
						}

						if (!resolved.whatsapp?.transport) {
							await whatsApp.transport.close?.()
						}

						mailbox?.close()
						pushSender?.close()
					},
					deliveryLeaseMilliseconds: DELIVERY_LEASE_MILLISECONDS,
					pushTopicAudiences: resolved.push?.topicAudiences ?? {},
					...(publisher && {
						publish: requestPublisher(publisher),
						// A publisher that cannot deliver in-process answers false.
						receiveLocally: (receiver) =>
							publisher.receiveLocally?.(
								[
									NotificationRequested.name,
								],
								(envelope) =>
									receiver(NotificationRequested.schema.parse(envelope.data)),
							) ?? false,
						track: (work) => publisher.track(work),
					}),
					email: {
						from: emailTransport.from,
						// Looked up once, on the first send: a provider of any module,
						// which may not be instantiated yet at this point.
						headers: lookupOnce<EmailHeadersContributor>(ref, EMAIL_HEADERS),
						...(email.layout && {
							layout: email.layout,
						}),
						replyTo: toAddressList(email.replyTo),
						transport: emailTransport.transport,
					},
					// Looked up on the first render, not here: the provider lives in
					// I18nModule, which may not be instantiated yet. A process that
					// only sends never renders, so it needs no I18nModule.
					i18n: () => {
						if (!i18n && resolved.i18n) {
							i18n = lookup(ref, resolved.i18n)
						}

						return i18n
					},
					logger,
					...(resolved.printInMemoryMessages && {
						printDelivered,
					}),
					recipientGroup,
					// Looked up on first use, like `i18n`: the adapter is the app's,
					// and only the worker calls it.
					recipients: () => {
						recipients ??= lookup(ref, resolved.recipients)

						return recipients
					},
					// Each store the app provides under its token, or the lib's
					// in-memory one — said once, on first use, never at boot.
					stores: () => {
						if (stores) {
							return stores
						}

						const inMemory: string[] = []
						const pick = <T>(
							token: symbol,
							name: string,
							fallback: () => T,
							configured?: T,
						): T => {
							const provided = lookup<T>(ref, token) ?? configured

							if (provided) {
								return provided
							}

							inMemory.push(name)

							return fallback()
						}

						stores = {
							deliveries: pick(
								NOTIFICATION_DELIVERY_STORE,
								'deliveries',
								() => new MemoryNotificationDeliveryStore(),
							),
							inbox: pick(
								NOTIFICATION_INBOX_STORE,
								'inbox',
								() => new MemoryNotificationInboxStore(),
							),
							preferences: pick(
								NOTIFICATION_PREFERENCE_STORE,
								'preferences',
								() => new MemoryNotificationPreferenceStore(),
							),
							pushDevices: pick(
								NOTIFICATION_PUSH_DEVICE_STORE,
								'push devices',
								() => new MemoryNotificationPushDeviceStore(),
							),
							pushSender: pick<NotificationPushSender>(
								NOTIFICATION_PUSH_SENDER,
								'push sender',
								() => new MemoryNotificationPushSender(),
								pushSender,
							),
							realtime: pick<NotificationRealtimePublisher>(
								NOTIFICATION_REALTIME_PUBLISHER,
								'realtime publisher',
								() => new MemoryNotificationRealtimePublisher(),
								realtimePublisher,
							),
						}

						if (inMemory.length > 0) {
							logger.warn(
								`notifications kept in this process' memory (${inMemory.join(', ')}): no provider under their tokens — a redelivery to another instance repeats them, and nothing survives a restart`,
							)
						}

						return stores
					},
					templates: registry,
					topics,
					whatsapp: {
						delivery: whatsApp.delivery,
						metadata: lookupOnce<WhatsAppMetadataContributor>(
							ref,
							WHATSAPP_METADATA,
						),
						templates: whatsAppTemplates,
						transport: whatsApp.transport,
					},
				}
			},
		})

		// The Cloud API's and Kapso's clients, registered whatever the delivery: the
		// delivery may come from a `(config) => options` factory, read only
		// at boot. A `local` app calls neither.
		return {
			...module,
			imports: [
				...NotificationsModule._whatsAppHttpModules(),
			],
		}
	}

	/**
	 * One `forFeature` per client for every `forRoot`: Nest takes one module object
	 * imported twice as one registration, so a second `forRoot` fails on
	 * this module's own check — naming `forRoot` — and not on the client's.
	 */
	private static _whatsAppHttpModules(): DynamicModule[] {
		whatsAppHttpModules ??= [
			HttpModule.forFeature(WHATSAPP_HTTP_CLIENT, WHATSAPP_HTTP_CLIENT_OPTIONS),
			HttpModule.forFeature(
				WHATSAPP_KAPSO_HTTP_CLIENT,
				WHATSAPP_KAPSO_HTTP_CLIENT_OPTIONS,
			),
		]

		return whatsAppHttpModules
	}

	/**
	 * The module around a runtime provider — `forRoot` resolves it from the
	 * options; `createNotificationsTestingModule` hands one in.
	 */
	static fromRuntime(runtime: Provider): DynamicModule {
		registrations += 1

		return {
			exports: [
				EmailOutbox,
				NotificationAlertService,
				NotificationPipeline,
				NotificationInboxService,
				NotificationPreferenceService,
				NotificationPushDeviceService,
				NotificationService,
				RealtimeService,
				WhatsAppOutbox,
			],
			global: true,
			module: NotificationsModule,
			providers: [
				{
					provide: NOTIFICATIONS_REGISTRATION,
					useValue: registrations,
				},
				runtime,
				ChannelService,
				EmailOutbox,
				NotificationAlertService,
				NotificationInboxService,
				NotificationLocalReceiver,
				NotificationPipeline,
				NotificationPreferenceService,
				NotificationPushDeviceService,
				NotificationService,
				RealtimeService,
				WhatsAppOutbox,
			],
		}
	}

	private static _resolveOptions(
		options: NotificationsOptionsInput,
		config?: ConfigService,
	): NotificationsModuleOptions {
		if (typeof options !== 'function') {
			return options
		}

		if (!config) {
			throw new Error(
				'[NotificationsModule] forRoot((config) => ...) requires ConfigModule (@turystack/nestjs-config) to be registered',
			)
		}

		return options(config)
	}
}
