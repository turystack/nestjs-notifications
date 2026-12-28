import {
	defineEvent,
	type EventContract,
	type EventPayload,
	eventIdentifierSchema,
} from '@turystack/nestjs-events'
import { z } from 'zod'

const id = z.string().min(1)

/** Someone without an account, as `send` checked them: digits for the number. */
export const notificationContactSchema = z.object({
	email: z.string().min(1).nullable(),
	locale: z.string().min(1),
	phone: z
		.string()
		.regex(/^[1-9]\d{7,14}$/)
		.nullable(),
})

/**
 * The recipients on the wire, told apart by `kind`: the people and contacts
 * a `'listed'` topic's `send` named, the team of an organization or of a
 * workspace the worker resolves through the app's port, or a recipient
 * group's input the worker hands to the domain's resolver.
 */
export const notificationRecipientsSchema = z.discriminatedUnion('kind', [
	z.object({
		contacts: z.array(notificationContactSchema),
		kind: z.literal('people'),
		user_ids: z.array(id),
	}),
	z.object({
		kind: z.literal('organization'),
		organization_id: id,
	}),
	z.object({
		kind: z.literal('workspace'),
		workspace_id: id,
	}),
	z.object({
		/** The group's id — the topic's own, checked by the worker. */
		group: id,
		/** The group's input as `send` passed it; the worker parses it again. */
		input: z.record(z.string(), z.unknown()),
		kind: z.literal('group'),
	}),
])

/**
 * One notification on the bus: the topic id, the caller's identifier of the
 * fact, the payload as the caller passed it (the worker parses it with the
 * topic's schema, so a transform runs once there) and who it goes to —
 * never a rendered message or a person's address book.
 */
export const notificationRequestSchema = z.object({
	/**
	 * The person whose action caused it (who invited, who paid); `null` —
	 * or absent, on a request of an earlier version — for none (a job, the
	 * system).
	 */
	actor_user_id: id.nullable().optional(),
	/** What the `EMAIL_HEADERS` contributor added on `send`, in the caller's context. */
	email_headers: z.record(z.string(), z.string()).optional(),
	/**
	 * The caller's identifier of the fact (`eventIdentifier(stay.custody_stay_id)`):
	 * every delivery is keyed by it, so a retried use-case notifies once.
	 * Absent on a request of an earlier version, whose `identifier` is it.
	 */
	fact_identifier: eventIdentifierSchema.optional(),
	/** The event's own, the topic in it (`requestIdentifier`): what the outbox and the bus tell requests apart by. */
	identifier: eventIdentifierSchema,
	/**
	 * The organization it belongs to — the inbox of a console or a
	 * management app lists one organization's; `null` (or absent) for none.
	 */
	organization_id: id.nullable().optional(),
	payload: z.record(z.string(), z.unknown()),
	recipients: notificationRecipientsSchema,
	topic: id,
	/** What the `WHATSAPP_METADATA` contributor added on `send`. */
	whatsapp_metadata: z.record(z.string(), z.string()).optional(),
	/** The workspace (location) the notification belongs to; `null` for none. */
	workspace_id: id.nullable(),
})

/**
 * The event `notificationService.send` publishes and `NotificationHandler`
 * consumes. Pass it to the app's handler:
 * `@Handler('eventbridge-sqs', { event: NotificationRequested })`.
 */
export const NotificationRequested: EventContract<
	'turystack.notification.requested',
	typeof notificationRequestSchema
> = defineEvent('turystack.notification.requested', notificationRequestSchema)

/** The payload of {@link NotificationRequested}. */
export type NotificationRequest = EventPayload<typeof NotificationRequested>

/** The recipients of a {@link NotificationRequest}. */
export type NotificationRequestRecipients = z.infer<
	typeof notificationRecipientsSchema
>

/** A contact of a {@link NotificationRequest}. */
export type NotificationRequestContact = z.infer<
	typeof notificationContactSchema
>
