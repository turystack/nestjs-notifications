import {
	BadGatewayError,
	BadRequestError,
	InternalServerError,
	NotFoundError,
} from '@turystack/exceptions'

import type { DeliveryChannel } from '@/notifications.constants.js'

/*
 * Each class carries the stable code `notifications.<name>` on its instance
 * `code` and a human `message`, keeping its category's status and
 * `instanceof` (`InternalServerError`, `BadGatewayError`). `nestjs-server`
 * spreads `metadata` into the API's error body, so there is none: the
 * channel and the template id sit on `channel` and `template`, for the log
 * line. Never a subject, a body, a prop or a provider message: the message
 * itself can carry a secret — the sign-in code in a subject or a WhatsApp
 * parameter, an invitation link's token — and a free text is not masked by
 * key. An address or a number is contact data and stays readable where an
 * error carries it (`NotificationRecipientInvalidError.to`). The provider's own
 * code rides on `cause`, a fixed string.
 */

/** A delivery named a template no registered topic declares. HTTP 500. */
export class NotificationTemplateUnknownError extends InternalServerError {
	static readonly code = 'notifications.template_unknown'

	/** The channel — for the log line, not the API body. */
	readonly channel: DeliveryChannel

	/** The template's id — for the log line, not the API body. */
	readonly template: string

	constructor(channel: DeliveryChannel, template: string) {
		super(
			'The message template is not registered.',
			undefined,
			NotificationTemplateUnknownError.code,
		)
		this.channel = channel
		this.template = template
	}
}

/** `locale` was missing or empty — the lib never guesses one. HTTP 500. */
export class NotificationLocaleRequiredError extends InternalServerError {
	static readonly code = 'notifications.locale_required'

	readonly channel: DeliveryChannel

	readonly template: string

	constructor(channel: DeliveryChannel, template: string) {
		super(
			'The message needs a locale.',
			undefined,
			NotificationLocaleRequiredError.code,
		)
		this.channel = channel
		this.template = template
	}
}

/** `to` was empty. HTTP 500. */
export class NotificationRecipientRequiredError extends InternalServerError {
	static readonly code = 'notifications.recipient_required'

	readonly channel: DeliveryChannel

	readonly template: string

	constructor(channel: DeliveryChannel, template: string) {
		super(
			'The message needs a recipient.',
			undefined,
			NotificationRecipientRequiredError.code,
		)
		this.channel = channel
		this.template = template
	}
}

/**
 * A WhatsApp `to` that is no international number: fewer than 8 or more
 * than 15 digits, a leading 0, letters. HTTP 500. The number as given sits
 * on `to`, for the log line — contact data, never the API body.
 */
export class NotificationRecipientInvalidError extends InternalServerError {
	static readonly code = 'notifications.recipient_invalid'

	readonly channel: DeliveryChannel

	readonly template: string

	/** The `to` the caller passed, as given — for the log line, not the API body. */
	readonly to?: string

	constructor(channel: DeliveryChannel, template: string, to?: string) {
		super(
			'The message recipient is invalid.',
			undefined,
			NotificationRecipientInvalidError.code,
		)
		this.channel = channel
		this.template = template

		if (to !== undefined) {
			this.to = to
		}
	}
}

/**
 * The properties failed the template's `properties` schema, or the call has
 * no usable `identifier`. HTTP 500. `paths` names the failing fields — the
 * values stay out: a property can be a secret (the sign-in code, a link's
 * token).
 */
export class NotificationPropertiesInvalidError extends InternalServerError {
	static readonly code = 'notifications.properties_invalid'

	readonly channel: DeliveryChannel

	readonly template: string

	readonly paths: readonly string[]

	/**
	 * @param paths - failing fields; a key that is not an identifier is `*`.
	 * @param cause - the name of an error the schema threw, when it threw.
	 */
	constructor(
		channel: DeliveryChannel,
		template: string,
		paths: readonly string[],
		cause?: string,
	) {
		super(
			'The message data is invalid.',
			undefined,
			NotificationPropertiesInvalidError.code,
		)
		this.channel = channel
		this.template = template
		this.paths = paths

		if (cause !== undefined) {
			this.cause = cause
		}
	}
}

/**
 * The template threw while building the message, or translations could not
 * be loaded. HTTP 500; `cause` is the thrown error's name.
 */
export class NotificationRenderError extends InternalServerError {
	static readonly code = 'notifications.render_failed'

	readonly channel: DeliveryChannel

	readonly template: string

	constructor(channel: DeliveryChannel, template: string, cause?: string) {
		super(
			'The message could not be rendered.',
			undefined,
			NotificationRenderError.code,
		)
		this.channel = channel
		this.template = template

		if (cause !== undefined) {
			this.cause = cause
		}
	}
}

/**
 * The transport refused or could not reach the provider. HTTP 502; `cause`
 * is the provider's code (`MessageRejected`, `ECONNECTION`, Meta's
 * `131026`), never its message: a free text that can echo the message it
 * refused, secret included.
 */
export class NotificationTransportError extends BadGatewayError {
	static readonly code = 'notifications.transport_failed'

	readonly channel: DeliveryChannel

	readonly template: string

	/** `'ses'`, `'smtp'`, `'meta'`, `'memory'` — for the log line. */
	readonly transport: string

	constructor(
		channel: DeliveryChannel,
		template: string,
		transport: string,
		cause?: string,
	) {
		super(
			'The message could not be delivered.',
			undefined,
			NotificationTransportError.code,
		)
		this.channel = channel
		this.template = template
		this.transport = transport

		if (cause !== undefined) {
			this.cause = cause
		}
	}
}

/**
 * An e-mail render needed translations but `forRoot` has no `i18n`, or its
 * token is not provided (`I18nModule.forRoot` missing). HTTP 500.
 */
export class NotificationI18nMissingError extends InternalServerError {
	static readonly code = 'notifications.i18n_missing'

	readonly channel: DeliveryChannel

	readonly template: string

	constructor(channel: DeliveryChannel, template: string) {
		super(
			'The message has no translations configured.',
			undefined,
			NotificationI18nMissingError.code,
		)
		this.channel = channel
		this.template = template
	}
}

/**
 * `send` named a topic `NotificationsModule.forRoot({ topics })` did not
 * register, or the worker received one it does not know — the API and the
 * workers registered different topics. HTTP 500.
 */
export class NotificationTopicUnknownError extends InternalServerError {
	static readonly code = 'notifications.topic_unknown'

	/** The topic's id — for the log line, not the API body. */
	readonly topic: string

	constructor(topic: string) {
		super(
			'The notification topic is not registered.',
			undefined,
			NotificationTopicUnknownError.code,
		)
		this.topic = topic
	}
}

/**
 * The payload failed the topic's schema (or a channel template's), or the
 * call has no usable `identifier`. HTTP 500. `paths` names the failing
 * fields — the values stay out: a payload can carry a secret (a sign-in
 * code, a link's token).
 */
export class NotificationPayloadInvalidError extends InternalServerError {
	static readonly code = 'notifications.payload_invalid'

	readonly topic: string

	readonly paths: readonly string[]

	/**
	 * @param paths - failing fields; a key that is not an identifier is `*`.
	 * @param cause - the name of an error the schema threw, when it threw.
	 */
	constructor(topic: string, paths: readonly string[], cause?: string) {
		super(
			'The notification data is invalid.',
			undefined,
			NotificationPayloadInvalidError.code,
		)
		this.topic = topic
		this.paths = paths

		if (cause !== undefined) {
			this.cause = cause
		}
	}
}

/**
 * The recipients of a `send` do not fit its topic's `recipients`, or name
 * nobody, or someone the wrong way: a `'listed'` topic with no one listed,
 * a blank id, an address or a number that is not one, a contact without a
 * locale; a `'team'` topic without an organization or workspace; a group's
 * topic without its input; a field of another form. In the worker: a
 * request whose group is not the topic's, or a resolver that answered no
 * list. HTTP 500. `reason` is a fixed text, never the value.
 */
export class NotificationRecipientsInvalidError extends InternalServerError {
	static readonly code = 'notifications.recipients_invalid'

	readonly topic: string

	/**
	 * What is wrong — for the log line: `'empty'`, `'user_id'`, `'email'`,
	 * `'phone'`, `'locale'`, `'shape'`, `'team_scope'` (a team topic without
	 * `organization_id` or `workspace_id`), `'recipients_input'` (a group's
	 * topic without its input), `'listed_only'` / `'group_only'` (people or
	 * a group's input given to a topic of another form), `'group'` /
	 * `'group_result'` (the worker's: a group not the topic's, a resolver
	 * that answered no list), `'realtime_only'` (recipients given to a
	 * realtime-only topic), `'channel'` (a channel given to any other).
	 */
	readonly reason: string

	constructor(topic: string, reason: string) {
		super(
			'The notification recipients are invalid.',
			undefined,
			NotificationRecipientsInvalidError.code,
		)
		this.topic = topic
		this.reason = reason
	}
}

/**
 * The worker had to resolve people (a `user_id`, the team of an
 * organization or of a workspace) and the app's `recipients` adapter is not
 * provided in this process. HTTP 500; thrown, so the record is retried and
 * lands in the DLQ instead of the notification silently dropped.
 */
export class NotificationRecipientsUnavailableError extends InternalServerError {
	static readonly code = 'notifications.recipients_unavailable'

	readonly topic: string

	constructor(topic: string) {
		super(
			'The notification recipients cannot be resolved in this process.',
			undefined,
			NotificationRecipientsUnavailableError.code,
		)
		this.topic = topic
	}
}

/**
 * `send` was called in a process without `PublisherModule` or
 * `WorkersModule` (`@turystack/nestjs-events`). HTTP 500.
 */
export class NotificationPublisherMissingError extends InternalServerError {
	static readonly code = 'notifications.publisher_missing'

	readonly topic: string

	constructor(topic: string) {
		super(
			'The notification cannot be queued in this process.',
			undefined,
			NotificationPublisherMissingError.code,
		)
		this.topic = topic
	}
}

/**
 * Another worker holds the delivery right now (its lease has not run out).
 * HTTP 500; thrown, so the record is retried after the other attempt
 * settled — sent, it is skipped then; failed, it is tried again.
 */
export class NotificationDeliveryBusyError extends InternalServerError {
	static readonly code = 'notifications.delivery_busy'

	readonly channel: DeliveryChannel

	/** The delivery's key — for the log line. */
	readonly key: string

	constructor(channel: DeliveryChannel, key: string) {
		super(
			'The notification delivery is in progress elsewhere.',
			undefined,
			NotificationDeliveryBusyError.code,
		)
		this.channel = channel
		this.key = key
	}
}

/**
 * A realtime publish named a channel AppSync Events refuses — more than
 * four segments, or one holding anything but letters, digits and dashes —
 * or an event without a `type`. HTTP 500: the caller's code builds the
 * channel (`realtimeChannel(…)`), never a person.
 */
export class NotificationRealtimeChannelInvalidError extends InternalServerError {
	static readonly code = 'notifications.realtime_channel_invalid'

	/** The channel as given — for the log line, not the API body. */
	readonly channel: string

	constructor(channel = '') {
		super(
			'The realtime channel is invalid.',
			undefined,
			NotificationRealtimeChannelInvalidError.code,
		)
		this.channel = channel
	}
}

/**
 * The person has no such notification — none of that id, or another
 * person's (the same answer: an id reveals nothing). HTTP 404.
 */
export class NotificationNotFoundError extends NotFoundError {
	static readonly code = 'notifications.notification_not_found'

	/** The id asked about — for the log line, not the API body. */
	readonly notificationId: string

	/** Defaults to `''`: a contract builds the class with no argument. */
	constructor(notificationId = '') {
		super(
			'The notification was not found.',
			undefined,
			NotificationNotFoundError.code,
		)
		this.notificationId = notificationId
	}
}

/** The person has no such push device. HTTP 404. */
export class NotificationPushDeviceNotFoundError extends NotFoundError {
	static readonly code = 'notifications.push_device_not_found'

	/** The id asked about — for the log line, not the API body. */
	readonly pushDeviceId: string

	constructor(pushDeviceId = '') {
		super(
			'The push device was not found.',
			undefined,
			NotificationPushDeviceNotFoundError.code,
		)
		this.pushDeviceId = pushDeviceId
	}
}

/**
 * A preference change names a category and channel that is not a switch of
 * the app's catalog: no topic of the app offers it (`unknown`), or only
 * mandatory topics do (`mandatory`) — those are always sent and listed
 * apart, in `always`. HTTP 400; the pair rides on `category` and
 * `channel`, for the log line.
 */
export class NotificationPreferenceInvalidError extends BadRequestError {
	static readonly code = 'notifications.preference_invalid'

	readonly category: string

	readonly channel: string

	/** `'unknown'` or `'mandatory'` — for the log line. */
	readonly reason: string

	constructor(category = '', channel = '', reason = 'unknown') {
		super(
			'The notification preference cannot be changed.',
			undefined,
			NotificationPreferenceInvalidError.code,
		)
		this.category = category
		this.channel = channel
		this.reason = reason
	}
}

/**
 * An alert source's row is not an open item of one of its alerts — an
 * `alert_id` the source does not list, a blank `subject_id`, a `since`
 * that is no instant, a `level` out of the closed set (or none for an alert
 * without a default), `variables` the alert's schema refuses, or an action
 * whose `to` failed. The whole list fails with it. HTTP 500.
 */
export class NotificationAlertInvalidError extends InternalServerError {
	static readonly code = 'notifications.alert_invalid'

	/** The alert, or `<source>:<alert_id>` for an unknown one — for the log line, not the API body. */
	readonly alert: string

	/**
	 * What was wrong: `alert_unknown`, `invalid_row`, `subject_invalid`,
	 * `since_invalid`, `level_invalid`, `level_missing`, `variables_invalid`,
	 * `action_failed`.
	 */
	readonly reason: string

	constructor(alert = '', reason = '') {
		super(
			'An alert could not be computed.',
			undefined,
			NotificationAlertInvalidError.code,
		)
		this.alert = alert
		this.reason = reason
	}
}
