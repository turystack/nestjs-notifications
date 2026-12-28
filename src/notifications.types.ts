import type { Type } from '@nestjs/common'
import type { I18nGetOptions, I18nTranslator } from '@turystack/nestjs-i18n'

import type { TemplateChannel } from '@/notifications.constants.js'

import type { NotificationAlertSource } from '@/alert/alert.define.js'
import type { AnyEmailTemplate } from '@/email/email.define.js'
import type { EmailChannelOptions } from '@/email/email.types.js'
import type { PushChannelOptions } from '@/push/platform.push-sender.js'
import type { RealtimeChannelOptions } from '@/realtime/realtime.factory.js'
import type { NotificationRecipientsPort } from '@/recipients/recipients.types.js'
import type { AnyTopic } from '@/topic/topic.define.js'
import type { AnyWhatsAppTemplate } from '@/whatsapp/whatsapp.define.js'
import type { WhatsAppChannelOptions } from '@/whatsapp/whatsapp.types.js'

/**
 * What the lib needs from `I18nService` (`@turystack/nestjs-i18n`): the same
 * two methods, typed structurally. Passing `I18nService` as the `i18n` option
 * type-checks it against this contract at the app's build.
 */
export type NotificationI18n = {
	/** The supported locale for `locale`, or the fallback. */
	resolve(locale?: string | null): string
	/**
	 * use-intl's `t` for `locale`, typed by the `I18nRegistry`. The lib asks
	 * for the strict one (`{ strict: true }`): a key it cannot translate
	 * throws instead of reaching the message as a raw key.
	 */
	get(locale?: string | null, options?: I18nGetOptions): Promise<I18nTranslator>
}

/** A template of any channel and properties — what the template registry holds. */
export type AnyNotificationTemplate = AnyEmailTemplate | AnyWhatsAppTemplate

/** Options of {@link NotificationsModule.forRoot}. */
export type NotificationsModuleOptions = {
	/**
	 * The alert sources the app serves (`GET /notification-alerts`): one
	 * per domain (`defineNotificationAlertSource`), one SQL statement for its
	 * alerts, run on PostgreSQL when the alerts are read — never stored.
	 * Every alert belongs to exactly one source.
	 */
	alertSources?: readonly NotificationAlertSource[]
	/** The e-mail channel: sender, layout, transport. */
	email?: EmailChannelOptions
	/**
	 * The token that provides translations — pass `I18nService` from
	 * `@turystack/nestjs-i18n`. Read on the first render (e-mail, push), so
	 * a process that only `send`s (the API) may omit it. WhatsApp uses it,
	 * when set, only to resolve the locale.
	 */
	i18n?: Type<NotificationI18n>
	/**
	 * Also print each message kept in memory — an e-mail without `from`, a
	 * WhatsApp message on `local` delivery — to stdout: template, recipients,
	 * locale and the payload, so a developer reads a code or a link in the
	 * terminal. It skips the logger and its secret redaction, so turn it on
	 * only where the process runs on the developer's machine
	 * (`isLiveEnvironment()`). Default `false`.
	 */
	printInMemoryMessages?: boolean
	/**
	 * The push channel: `delivery` (`PUSH_DELIVERY`, `local` by default —
	 * every push kept in the local outbox) and, for `live`, the APNs key and
	 * the FCM service account. A provider under `NOTIFICATION_PUSH_SENDER`
	 * wins over it.
	 */
	push?: PushChannelOptions
	/**
	 * The realtime channel: with `endpoint` (`REALTIME_EVENTS_ENDPOINT`),
	 * AppSync Events signed with IAM in `region` (`REALTIME_EVENTS_REGION`,
	 * else the endpoint's AWS host's); without, the local
	 * realtime outbox. A provider under `NOTIFICATION_REALTIME_PUBLISHER`
	 * wins over it.
	 */
	realtime?: RealtimeChannelOptions
	/**
	 * The app's adapter that turns user ids and teams into people
	 * (`NotificationRecipientsPort`). Looked up across the app by the worker
	 * on first use — the API, which only `send`s, never calls it.
	 */
	recipients: Type<NotificationRecipientsPort>
	/** Every topic this app sends; ids unique. Their templates are registered with them. */
	topics: readonly AnyTopic[]
	/** The WhatsApp channel: `delivery` and the Cloud API's values. Unset: `local`. */
	whatsapp?: WhatsAppChannelOptions
}

/** What the channel deliverer returns for each message it sent. */
export type ChannelSent = {
	channel: TemplateChannel
	/** The resolved locale. */
	locale: string
	/** The provider's id (SES `MessageId`, SMTP `Message-ID`, Meta's `wamid.…`). */
	messageId?: string
	template: string
}
