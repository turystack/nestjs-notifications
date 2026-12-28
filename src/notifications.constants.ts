/** DI token of the resolved runtime: options, registries, transports, stores. */
export const NOTIFICATIONS_RUNTIME = Symbol('NOTIFICATIONS_RUNTIME')

/**
 * DI token holding a number unique to each `forRoot` call. Only matters under
 * Nest's opt-in `moduleIdGeneratorAlgorithm: 'deep-hash'`, where two calls
 * would otherwise hash alike and merge into one module.
 */
export const NOTIFICATIONS_REGISTRATION = Symbol('NOTIFICATIONS_REGISTRATION')

/**
 * The channels a template renders for. Every e-mail or WhatsApp template
 * belongs to one; the worker finds a template by channel and id.
 */
export const TEMPLATE_CHANNELS = [
	'email',
	'whatsapp',
] as const

/** One template channel: `'email'` or `'whatsapp'`. */
export type TemplateChannel = (typeof TEMPLATE_CHANNELS)[number]

/**
 * The channels that leave the process as a delivery — one record per
 * channel and recipient in the delivery store, sent once.
 */
export const DELIVERY_CHANNELS = [
	'email',
	'whatsapp',
	'push',
] as const

/** One delivery channel: `'email'`, `'whatsapp'` or `'push'`. */
export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number]

/**
 * The channels a person chooses in the preferences: the in-app inbox and
 * the three deliveries. Realtime is not one — it only refreshes an open
 * inbox. Snake case, as stored and as the routes show them.
 */
export const NOTIFICATION_CHANNELS = [
	'in_app',
	'email',
	'whatsapp',
	'push',
] as const

/** One channel of the preferences. */
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number]

/**
 * The levels of an alert, most urgent first — the order
 * `GET /notification-alerts` answers them in.
 */
export const NOTIFICATION_ALERT_LEVELS = [
	'critical',
	'warning',
	'info',
] as const

export type NotificationAlertLevel = (typeof NOTIFICATION_ALERT_LEVELS)[number]

/**
 * DI token of an optional `EmailHeadersContributor`: headers added to
 * every e-mail the lib builds. Any module of the app may provide it —
 * `forRoot` looks it up across the app on first use, as it does the `i18n`
 * token — so a lib contributes headers (a test run's) without this one
 * depending on it. Called twice for a notification: on `send`, in the
 * caller's context (what it adds travels on the event), and in the worker,
 * with the recipient's address — what was gathered on `send` wins on a
 * shared name.
 * `Symbol.for`, so two installed copies of the lib still share the token.
 *
 * @example
 * ```ts
 * { provide: EMAIL_HEADERS, useValue: (email) => ({ 'x-request-id': currentRequestId() }) }
 * ```
 */
export const EMAIL_HEADERS = Symbol.for(
	'@turystack/nestjs-notifications/EMAIL_HEADERS',
)

/**
 * DI token of an optional `WhatsAppMetadataContributor`: the WhatsApp twin
 * of {@link EMAIL_HEADERS}. Its values are kept on the message the local
 * inbox holds (`WhatsAppOutbox`); they never reach Meta. What the test
 * audience marks a test run's message with.
 */
export const WHATSAPP_METADATA = Symbol.for(
	'@turystack/nestjs-notifications/WHATSAPP_METADATA',
)

/**
 * DI token of the in-app inbox store (`NotificationInboxStore`). Any module
 * of the app may provide it (the `/postgresql` tables); unset, the inbox
 * lives in this process' memory.
 */
export const NOTIFICATION_INBOX_STORE = Symbol.for(
	'@turystack/nestjs-notifications/NOTIFICATION_INBOX_STORE',
)

/**
 * DI token of the delivery store (`NotificationDeliveryStore`): what makes
 * each delivery go once. Unset, this process' memory — a redelivery to
 * another instance sends again.
 */
export const NOTIFICATION_DELIVERY_STORE = Symbol.for(
	'@turystack/nestjs-notifications/NOTIFICATION_DELIVERY_STORE',
)

/**
 * DI token of the preference store (`NotificationPreferenceStore`). Unset,
 * this process' memory: every channel on for everyone.
 */
export const NOTIFICATION_PREFERENCE_STORE = Symbol.for(
	'@turystack/nestjs-notifications/NOTIFICATION_PREFERENCE_STORE',
)

/**
 * DI token of the push device store (`NotificationPushDeviceStore`). Unset,
 * this process' memory, which knows no device until one is registered.
 */
export const NOTIFICATION_PUSH_DEVICE_STORE = Symbol.for(
	'@turystack/nestjs-notifications/NOTIFICATION_PUSH_DEVICE_STORE',
)

/**
 * DI token of the push sender (`NotificationPushSender`: APNs, FCM). Unset,
 * the local push outbox keeps every push instead of sending it.
 */
export const NOTIFICATION_PUSH_SENDER = Symbol.for(
	'@turystack/nestjs-notifications/NOTIFICATION_PUSH_SENDER',
)

/**
 * DI token of the realtime publisher (`NotificationRealtimePublisher`:
 * AppSync Events). Unset, the local realtime outbox keeps every event.
 */
export const NOTIFICATION_REALTIME_PUBLISHER = Symbol.for(
	'@turystack/nestjs-notifications/NOTIFICATION_REALTIME_PUBLISHER',
)

/**
 * DI token of the alert query runner (`NotificationAlertQueryRunner`): what
 * runs each alert source's statement on the project's database —
 * `NotificationsPostgresqlModule` binds it. No fallback: an app with alert
 * sources and no runner fails the boot.
 */
export const NOTIFICATION_ALERT_QUERY_RUNNER = Symbol.for(
	'@turystack/nestjs-notifications/NOTIFICATION_ALERT_QUERY_RUNNER',
)
