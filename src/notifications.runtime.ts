import type { NotificationRequest } from '@/notification.event.js'
import type { NotificationI18n } from '@/notifications.types.js'

import type { NotificationAlertQueryRunner } from '@/alert/alert.query-runner.js'
import type { NotificationAlertRegistry } from '@/alert/alert.registry.js'
import type { PrintedMessage } from '@/channel/channel.print.js'
import type { TemplateRegistry } from '@/channel/template.registry.js'
import type { NotificationDeliveryStore } from '@/delivery/delivery.store.js'
import type { EmailLayoutOptions } from '@/email/email.layout.js'
import type { EmailHeadersContributor } from '@/email/email.types.js'
import type { EmailTransport } from '@/email/transports/transport.interface.js'
import type { NotificationInboxStore } from '@/inbox/inbox.store.js'
import type { NotificationPreferenceStore } from '@/preference/preference.store.js'
import type {
	NotificationPushDeviceStore,
	NotificationPushSender,
} from '@/push/push.types.js'
import type { NotificationRealtimePublisher } from '@/realtime/realtime.publisher.js'
import type {
	AnyNotificationRecipientGroup,
	NotificationRecipientsResolver,
} from '@/recipients/recipients.define.js'
import type { NotificationRecipientsPort } from '@/recipients/recipients.types.js'
import type { TopicRegistry } from '@/topic/topic.registry.js'
import type { WhatsAppTransport } from '@/whatsapp/transports/transport.interface.js'
import type { ResolvedWhatsAppTemplates } from '@/whatsapp/whatsapp.settings.js'
import type {
	WhatsAppDelivery,
	WhatsAppMetadataContributor,
} from '@/whatsapp/whatsapp.types.js'

/** The levels the services log at. */
export type NotificationsLogger = {
	error(message: string, fields: Record<string, unknown>): void
	info(message: string, fields: Record<string, unknown>): void
	warn(message: string, fields: Record<string, unknown>): void
}

/** What the e-mail channel runs on. */
export type EmailRuntime = {
	from: string
	/**
	 * The app's `EMAIL_HEADERS` contributor, read on each `send` and
	 * each delivery: the provider is resolved after boot. Unset or `undefined`,
	 * only the call's headers travel.
	 */
	headers?: () => EmailHeadersContributor | undefined
	/** The brand and stage every template is wrapped with; unset, templates render bare. */
	layout?: EmailLayoutOptions
	replyTo: readonly string[]
	transport: EmailTransport
}

/** What the WhatsApp channel runs on. */
export type WhatsAppRuntime = {
	delivery: WhatsAppDelivery
	/**
	 * The app's `WHATSAPP_METADATA` contributor, read on each `send` and
	 * each delivery. Unset or `undefined`, the message carries no metadata.
	 */
	metadata?: () => WhatsAppMetadataContributor | undefined
	/**
	 * Each template's name and languages for this environment, resolved at
	 * boot. Unset, or a template missing, the definition's.
	 */
	templates?: ResolvedWhatsAppTemplates
	transport: WhatsAppTransport
}

/**
 * Where the worker keeps and sends what is not an e-mail or a WhatsApp
 * message: each one the app's provider under its token, or the lib's
 * in-memory one.
 */
export type NotificationStores = {
	deliveries: NotificationDeliveryStore
	inbox: NotificationInboxStore
	preferences: NotificationPreferenceStore
	pushDevices: NotificationPushDeviceStore
	pushSender: NotificationPushSender
	realtime: NotificationRealtimePublisher
}

/**
 * What asking for a notification needs — the part of the runtime
 * `NotificationService` and `RealtimeService` read. `NotificationsSenderModule`
 * builds only this.
 */
export type NotificationSenderRuntime = Pick<
	NotificationsRuntime,
	'logger' | 'publish' | 'topics' | 'track'
> & {
	email: Pick<EmailRuntime, 'headers'>
	stores: () => Pick<NotificationStores, 'realtime'>
	whatsapp: Pick<WhatsAppRuntime, 'metadata'>
}

/**
 * Everything the services run on, resolved once at boot by
 * `NotificationsModule.forRoot` — or built by hand in
 * `createNotificationsTestingModule`.
 */
export type NotificationsRuntime = {
	/**
	 * What runs the alert sources' statements, read on first use:
	 * `undefined` when the app provides none (`NOTIFICATION_ALERT_QUERY_RUNNER`).
	 */
	alertQueryRunner: () => NotificationAlertQueryRunner | undefined
	/** The topics' audience each app shows (`push.topicAudiences`). */
	pushTopicAudiences: Readonly<Record<string, string | null>>
	/** The alert sources and their alerts. */
	alerts: NotificationAlertRegistry
	/** The instant the worker stamps rows with. `() => new Date()` but in a test. */
	clock: () => Date
	/**
	 * Fails when a topic's recipient group has no resolver in this process —
	 * called on the boot of a process that delivers, once every provider
	 * exists (`onApplicationBootstrap`).
	 */
	assertRecipientGroups: () => void
	/** Closes the transports the module built; unset for the app's own. */
	closeTransports?: () => Promise<void> | void
	/**
	 * How long a worker holds a delivery it claimed before another may take
	 * it over — longer than the slowest send, shorter than the queue's
	 * visibility timeout.
	 */
	deliveryLeaseMilliseconds: number
	email: EmailRuntime
	/** Read on each render: the provider is resolved after boot. */
	i18n: () => NotificationI18n | undefined
	logger: NotificationsLogger
	/**
	 * Called with each message delivered into memory when the app turned
	 * `printInMemoryMessages` on; unset otherwise.
	 */
	printDelivered?: (message: PrintedMessage) => void
	/** Publishes a notification; `undefined` without a publisher in the app. */
	publish?: (request: NotificationRequest) => void
	/**
	 * Registers the in-process consumer of `NotificationRequested` with the
	 * publisher: true when the publisher delivers in-process (a test's
	 * `PublisherTestingModule`), false on a bus — every running app — whose
	 * queue the worker reads.
	 */
	receiveLocally?: (
		receiver: (request: NotificationRequest) => Promise<unknown>,
	) => boolean
	/**
	 * The resolver a domain's module provides for a recipient group, read on
	 * first use: `undefined` when no module provides it.
	 */
	recipientGroup: (
		group: AnyNotificationRecipientGroup,
	) => NotificationRecipientsResolver | undefined
	/**
	 * The app's recipients adapter, read on first use: `undefined` when the
	 * process does not provide it.
	 */
	recipients: () => NotificationRecipientsPort | undefined
	/** Read on first use: a provider of any module may stand for each one. */
	stores: () => NotificationStores
	/** The e-mail and WhatsApp templates of the topics, by channel and id. */
	templates: TemplateRegistry
	topics: TopicRegistry
	/**
	 * Hands a send nobody awaits to the app's publisher, whose `flush` a
	 * Lambda waits for before it freezes; `undefined` without a publisher.
	 */
	track?: (work: Promise<void>) => void
	whatsapp: WhatsAppRuntime
}
