import type { DynamicModule } from '@nestjs/common'
import type { I18nGetOptions, I18nTranslator } from '@turystack/nestjs-i18n'

import {
	type NotificationRequest,
	NotificationRequested,
} from '@/notification.event.js'
import {
	NotificationPipeline,
	type NotificationProcessed,
} from '@/notification.pipeline.js'
import { NotificationService } from '@/notification.service.js'
import { NOTIFICATIONS_RUNTIME } from '@/notifications.constants.js'
import { NotificationsModule } from '@/notifications.module.js'
import type {
	NotificationStores,
	NotificationsLogger,
	NotificationsRuntime,
} from '@/notifications.runtime.js'
import type {
	AnyNotificationTemplate,
	NotificationI18n,
} from '@/notifications.types.js'
import { resolveTestingLocale } from '@/testing.locale.js'

import type { NotificationAlertSource } from '@/alert/alert.define.js'
import type { NotificationAlertQueryRunner } from '@/alert/alert.query-runner.js'
import { createAlertRegistry } from '@/alert/alert.registry.js'
import { ChannelService } from '@/channel/channel.service.js'
import { createTemplateRegistry } from '@/channel/template.registry.js'
import { MemoryNotificationDeliveryStore } from '@/delivery/memory.delivery.store.js'
import { toAddressList } from '@/email/email.address.js'
import {
	assertEmailLayout,
	type EmailLayoutOptions,
} from '@/email/email.layout.js'
import type {
	EmailAddresses,
	EmailHeadersContributor,
} from '@/email/email.types.js'
import {
	type CapturedEmail,
	MemoryEmailTransport,
} from '@/email/transports/memory.transport.js'
import type { EmailTransport } from '@/email/transports/transport.interface.js'
import { MemoryNotificationInboxStore } from '@/inbox/memory.inbox.store.js'
import { MemoryNotificationPreferenceStore } from '@/preference/memory.preference.store.js'
import { MemoryNotificationPushDeviceStore } from '@/push/memory.push-device.store.js'
import { MemoryNotificationPushSender } from '@/push/memory.push-sender.js'
import { MemoryNotificationRealtimePublisher } from '@/realtime/memory.realtime.publisher.js'
import {
	MemoryNotificationRecipients,
	type MemoryNotificationRecipientsOptions,
} from '@/recipients/memory.recipients.js'
import type {
	AnyNotificationRecipientGroup,
	NotificationRecipientsResolver,
} from '@/recipients/recipients.define.js'
import type { NotificationRecipientsPort } from '@/recipients/recipients.types.js'
import type { AnyTopic, TopicPayload } from '@/topic/topic.define.js'
import {
	assertRecipientGroups,
	createTopicRegistry,
} from '@/topic/topic.registry.js'
import {
	type CapturedWhatsApp,
	MemoryWhatsAppTransport,
} from '@/whatsapp/transports/memory.transport.js'
import type { WhatsAppTransport } from '@/whatsapp/transports/transport.interface.js'
import {
	resolveWhatsAppTemplates,
	type WhatsAppTemplateSettings,
} from '@/whatsapp/whatsapp.settings.js'
import type { WhatsAppMetadataContributor } from '@/whatsapp/whatsapp.types.js'

export { MemoryNotificationDeliveryStore } from '@/delivery/memory.delivery.store.js'
export type {
	CapturedEmail,
	CapturedEmailListener,
	MemoryEmailTransportOptions,
} from '@/email/transports/memory.transport.js'
export { MemoryEmailTransport } from '@/email/transports/memory.transport.js'
export { MemoryNotificationInboxStore } from '@/inbox/memory.inbox.store.js'
export { MemoryNotificationPreferenceStore } from '@/preference/memory.preference.store.js'
export { MemoryNotificationPushDeviceStore } from '@/push/memory.push-device.store.js'
export {
	type CapturedPush,
	type CapturedPushListener,
	MemoryNotificationPushSender,
} from '@/push/memory.push-sender.js'
export {
	type CapturedRealtimeEvent,
	MemoryNotificationRealtimePublisher,
} from '@/realtime/memory.realtime.publisher.js'
export {
	MemoryNotificationRecipients,
	type MemoryNotificationRecipientsOptions,
} from '@/recipients/memory.recipients.js'
export type {
	CapturedWhatsApp,
	CapturedWhatsAppListener,
	MemoryWhatsAppTransportOptions,
} from '@/whatsapp/transports/memory.transport.js'
export { MemoryWhatsAppTransport } from '@/whatsapp/transports/memory.transport.js'

/** A recipient group and the resolver that stands for its domain's provider in a test. */
export type NotificationsTestingRecipientGroup = {
	group: AnyNotificationRecipientGroup
	resolver: NotificationRecipientsResolver
}

/** Options of {@link createNotificationsTestingModule}. */
export type NotificationsTestingOptions = {
	/** Every topic of the test. Their templates are registered with them. */
	topics?: readonly AnyTopic[]
	/** The alert sources `NotificationAlertService` runs, as `forRoot({ alertSources })`. */
	alertSources?: readonly NotificationAlertSource[]
	/** What runs their statements — a test's fake, or the PostgreSQL runner. */
	alertQueryRunner?: NotificationAlertQueryRunner
	/**
	 * Templates registered without a topic — a template's own test, which
	 * renders or sends it through `channels`.
	 */
	templates?: readonly AnyNotificationTemplate[]
	/**
	 * The instant the worker stamps rows with. Default: a fixed
	 * `2026-01-01T00:00:00.000Z`, so a row compares by value.
	 */
	clock?: () => Date
	/** Locale used when nothing in `locales` serves the requested one. */
	fallback?: string
	/** The e-mail sender. Defaults to `'Test <test@example.com>'`. */
	from?: string
	/**
	 * Stands for the app's `EMAIL_HEADERS` provider: headers added to every
	 * e-mail, on `send` and on delivery.
	 */
	headers?: EmailHeadersContributor
	/**
	 * Stands for the app's `email.layout`: the brand and stage each e-mail is
	 * wrapped with, checked as `forRoot` checks it. Unset, templates render
	 * bare — the body alone.
	 */
	layout?: EmailLayoutOptions
	/**
	 * Supported locales, resolved as `I18nService.resolve` does: `pt-BR`,
	 * `pt_BR`, `pt-PT` and `pt-PT,en;q=0.5` all give `pt-br`. Unset, every
	 * locale is accepted as given.
	 */
	locales?: readonly string[]
	/** Silent by default. */
	logger?: NotificationsLogger
	/** Stands for the app's `WHATSAPP_METADATA` provider. */
	metadata?: WhatsAppMetadataContributor
	/**
	 * Stands for `push.topicAudiences` of `forRoot`: the topics' audience an
	 * app shows, when it is not its own. Unset, each app shows its own.
	 */
	pushTopicAudiences?: Readonly<Record<string, string | null>>
	/**
	 * Stands for the app's recipients adapter: a port, or the people and
	 * teams of a {@link MemoryNotificationRecipients}. Default: an empty
	 * directory — only contacts are reached.
	 */
	recipients?: MemoryNotificationRecipientsOptions | NotificationRecipientsPort
	/**
	 * Stands for the domains' providers of the recipient groups the topics
	 * point at — an instance of the domain's resolver, or a fake. A topic's
	 * group left out fails here, as a missing provider fails the boot.
	 */
	recipientGroups?: readonly NotificationsTestingRecipientGroup[]
	replyTo?: EmailAddresses
	/** Replaces the in-memory stores, one by one. */
	stores?: Partial<NotificationStores>
	/**
	 * The `t` of a resolved locale. Unset, {@link keyTranslator}: every call
	 * returns its key and params. For real text, the app's `I18nService`:
	 * `(locale, options) => i18n.get(locale, options)` — `options` is
	 * `{ strict: true }`, as in production, so a missing key or a bad param
	 * fails the render instead of sending the key.
	 */
	translator?: (
		locale: string,
		options: I18nGetOptions,
	) => I18nTranslator | Promise<I18nTranslator>
	/** Replaces the in-memory e-mail transport — e.g. SMTP against a test server. */
	transport?: EmailTransport
	/** Replaces the WhatsApp local inbox — e.g. the Cloud API transport over a fake `fetch`. */
	whatsAppTransport?: WhatsAppTransport
	/**
	 * Stands for `whatsapp.templates` of `forRoot` (and the variables a
	 * definition's `env` names): each template's name and languages, by id,
	 * resolved as the module resolves them — `meta` delivery when
	 * `whatsAppTransport` is set, so a template without a name fails here.
	 */
	whatsAppTemplates?: Readonly<Record<string, WhatsAppTemplateSettings>>
}

/** The local outbox and store of every channel of {@link createNotificationsTestingModule}. */
export type NotificationsTestingStores = {
	deliveries: MemoryNotificationDeliveryStore
	inbox: MemoryNotificationInboxStore
	preferences: MemoryNotificationPreferenceStore
	pushDevices: MemoryNotificationPushDeviceStore
	pushSender: MemoryNotificationPushSender
	realtime: MemoryNotificationRealtimePublisher
}

/** A request `send` published for a topic, its payload typed by the topic. */
export type SentNotification<T extends AnyTopic> = NotificationRequest & {
	payload: TopicPayload<T>
}

/** What {@link createNotificationsTestingModule} returns. */
export type NotificationsTestingModule = {
	/**
	 * The channel deliverer on the same runtime: `render` a template, or
	 * `send` one inline to an address — a template's own test.
	 */
	channels: ChannelService
	/**
	 * E-mails the in-memory transport received, rendered. Stays empty when
	 * `options.transport` replaces it.
	 */
	emails: CapturedEmail[]
	/** Delivers every queued notification through the worker, in order. */
	flush(): Promise<NotificationProcessed[]>
	/** Global `NotificationsModule` on this runtime, for `Test.createTestingModule`. */
	module: DynamicModule
	/** The worker's body on the same runtime — `process(request)`. */
	pipeline: NotificationPipeline
	/** What `send` published and `flush` has not delivered yet. */
	queued: NotificationRequest[]
	/** The recipients port the worker reads. */
	recipients: NotificationRecipientsPort
	/** Forgets queued notifications and everything every channel kept. */
	reset(): void
	/**
	 * What `send` published for a topic since the last `reset`, in order,
	 * flushed or not — what a use-case's test asserts:
	 * `expect(notifications.sentOf(stayReceived)).toEqual([…])`.
	 */
	sentOf<T extends AnyTopic>(topic: T): SentNotification<T>[]
	/** A `NotificationService` outside Nest, on the same runtime. */
	service: NotificationService
	/**
	 * The stores and local outboxes of the in-app inbox, deliveries,
	 * preferences, push and realtime — the lib's own; one replaced through
	 * `options.stores` is the test's, and the worker uses that one.
	 */
	stores: NotificationsTestingStores
	/** The in-memory e-mail transport — unused when `options.transport` is set. */
	transport: MemoryEmailTransport
	/**
	 * WhatsApp messages the local inbox kept. Stays empty when
	 * `options.whatsAppTransport` replaces it.
	 */
	whatsApp: CapturedWhatsApp[]
	/** The WhatsApp local inbox — unused when `options.whatsAppTransport` is set. */
	whatsAppTransport: MemoryWhatsAppTransport
}

const silent: NotificationsLogger = {
	error: () => undefined,
	info: () => undefined,
	warn: () => undefined,
}

const FIXED_INSTANT = '2026-01-01T00:00:00.000Z'

/** `{"orgName":"Acme"}` — params sorted by name, so the text is stable. */
function describeParams(values: unknown): string {
	if (typeof values !== 'object' || values === null) {
		return ''
	}

	const entries = Object.entries(values).sort(([left], [right]) =>
		left < right ? -1 : left > right ? 1 : 0,
	)

	return entries.length === 0
		? ''
		: ` ${JSON.stringify(Object.fromEntries(entries))}`
}

/**
 * A `t` that answers with its key and params instead of a translation, so a
 * test asserts which keys a template used without loading messages:
 * `t('iam.invite.subject', { orgName: 'Acme' })` gives
 * `'iam.invite.subject {"orgName":"Acme"}'`, `t('iam.invite.cta')` gives
 * `'iam.invite.cta'`. `has` is always `true`; `raw` returns the key.
 */
export function keyTranslator(): I18nTranslator {
	const t = (key: string, values?: unknown) => `${key}${describeParams(values)}`

	return Object.assign(t, {
		has: () => true,
		markup: t,
		raw: (key: string) => key,
		rich: t,
	}) as unknown as I18nTranslator
}

function isPort(
	value: MemoryNotificationRecipientsOptions | NotificationRecipientsPort,
): value is NotificationRecipientsPort {
	return (
		typeof (value as Partial<NotificationRecipientsPort>).findUsers ===
		'function'
	)
}

/**
 * `NotificationsModule` on in-memory stores and local outboxes of every
 * channel, a capturing publisher and a fake `I18nService` — no database,
 * SES, SMTP, Meta, APNs, FCM, AppSync or EventBridge, no `I18nModule`.
 * Locales resolve as `I18nService.resolve` does; `t` is
 * {@link keyTranslator} unless `translator` is set.
 *
 * `send` lands in `queued`; `flush()` runs each through the worker
 * (recipients, preferences, inbox, deliveries), as `NotificationHandler`
 * would, after the trip through the event's schema.
 *
 * @example
 * ```ts
 * const notifications = createNotificationsTestingModule({
 *   topics: [custodyStayReceived],
 *   recipients: { users: [{ user_id: 'usr_1', email: 'ana@acme.com', phone: null, locale: 'pt-BR' }] },
 * })
 * const app = await Test.createTestingModule({
 *   imports: [notifications.module],
 *   providers: [ReceiveStayUseCase],
 * }).compile()
 *
 * await app.get(ReceiveStayUseCase).execute(input)
 * await notifications.flush()
 * expect(notifications.stores.inbox.records).toHaveLength(1)
 * ```
 */
export function createNotificationsTestingModule(
	options: NotificationsTestingOptions,
): NotificationsTestingModule {
	const memory = new MemoryEmailTransport()
	const whatsAppMemory = new MemoryWhatsAppTransport()
	const queued: NotificationRequest[] = []
	const sent: NotificationRequest[] = []
	const locales = options.locales
	const fallback = options.fallback ?? locales?.[0] ?? 'en'
	const fake = keyTranslator()
	const translator = options.translator ?? (() => fake)
	// With `locales`, resolution is I18nService's: case and `_` folded, subtags
	// dropped, a same-language sibling, Accept-Language weights.
	const resolve = (locale?: string | null): string => {
		if (!locales) {
			if (!locale) {
				return fallback
			}

			const trimmedLocale = locale.trim()

			return trimmedLocale ? locale : fallback
		}

		return resolveTestingLocale(locale, locales, fallback)
	}

	if (options.layout) {
		assertEmailLayout(options.layout)
	}

	const i18n: NotificationI18n = {
		get: async (locale, getOptions = {}) =>
			translator(resolve(locale), getOptions),
		resolve,
	}
	const topics = createTopicRegistry(options.topics ?? [])
	const alerts = createAlertRegistry(options.alertSources ?? [])
	const templates = [
		...new Set([
			...topics.templates(),
			...(options.templates ?? []),
		]),
	]
	const resolvers = new Map<
		AnyNotificationRecipientGroup,
		NotificationRecipientsResolver
	>(
		(options.recipientGroups ?? []).map(({ group, resolver }) => [
			group,
			resolver,
		]),
	)
	const recipientGroup = (group: AnyNotificationRecipientGroup) =>
		resolvers.get(group)

	assertRecipientGroups(topics, recipientGroup)

	const recipients =
		options.recipients && isPort(options.recipients)
			? options.recipients
			: new MemoryNotificationRecipients(options.recipients)
	const local: NotificationsTestingStores = {
		deliveries: new MemoryNotificationDeliveryStore(),
		inbox: new MemoryNotificationInboxStore(),
		preferences: new MemoryNotificationPreferenceStore(),
		pushDevices: new MemoryNotificationPushDeviceStore(),
		pushSender: new MemoryNotificationPushSender(),
		realtime: new MemoryNotificationRealtimePublisher(),
	}
	const stores: NotificationStores = {
		...local,
		...options.stores,
	}
	const runtime: NotificationsRuntime = {
		alertQueryRunner: () => options.alertQueryRunner,
		alerts,
		assertRecipientGroups: () => assertRecipientGroups(topics, recipientGroup),
		clock: options.clock ?? (() => new Date(FIXED_INSTANT)),
		deliveryLeaseMilliseconds: 60_000,
		email: {
			from: options.from ?? 'Test <test@example.com>',
			headers: () => options.headers,
			...(options.layout && {
				layout: options.layout,
			}),
			replyTo: toAddressList(options.replyTo),
			transport: options.transport ?? memory,
		},
		i18n: () => i18n,
		logger: options.logger ?? silent,
		publish: (request) => {
			queued.push(request)
			sent.push(request)
		},
		pushTopicAudiences: options.pushTopicAudiences ?? {},
		recipientGroup,
		recipients: () => recipients,
		stores: () => stores,
		templates: createTemplateRegistry(templates),
		topics,
		whatsapp: {
			delivery: options.whatsAppTransport ? 'meta' : 'local',
			metadata: () => options.metadata,
			templates: resolveWhatsAppTemplates({
				delivery: options.whatsAppTransport ? 'meta' : 'local',
				...(options.whatsAppTemplates && {
					settings: options.whatsAppTemplates,
				}),
				templates,
			}),
			transport: options.whatsAppTransport ?? whatsAppMemory,
		},
	}
	const channels = new ChannelService(runtime)
	const pipeline = new NotificationPipeline(runtime, channels)
	const service = new NotificationService(runtime)

	return {
		channels,
		emails: memory.sent,
		async flush() {
			const results: NotificationProcessed[] = []

			// One at a time, removed only once processed: a failure leaves it, and
			// everything behind it, in `queued`.
			while (queued.length > 0) {
				const request = queued[0] as NotificationRequest

				// What the worker receives went through the wire and the event's
				// schema: a payload value that cannot be cloned (a function) fails
				// here as it would in the queue.
				const delivered = NotificationRequested.schema.parse(
					structuredClone(request),
				)

				results.push(await pipeline.process(delivered))
				queued.shift()
			}

			return results
		},
		module: NotificationsModule.fromRuntime({
			provide: NOTIFICATIONS_RUNTIME,
			useValue: runtime,
		}),
		pipeline,
		queued,
		recipients,
		reset() {
			queued.length = 0
			sent.length = 0
			memory.clear()
			whatsAppMemory.clear()
			local.deliveries.clear()
			local.inbox.clear()
			local.preferences.clear()
			local.pushDevices.clear()
			local.pushSender.clear()
			local.realtime.clear()
		},
		sentOf<T extends AnyTopic>(topic: T) {
			return sent.filter(
				(request) => request.topic === topic.id,
			) as SentNotification<T>[]
		},
		service,
		stores: local,
		transport: memory,
		whatsApp: whatsAppMemory.sent,
		whatsAppTransport: whatsAppMemory,
	}
}
