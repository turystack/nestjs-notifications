import { Inject, Injectable } from '@nestjs/common'
import type { z } from 'zod'

import type {
	NotificationRequest,
	NotificationRequestRecipients,
} from '@/notification.event.js'
import { NOTIFICATIONS_RUNTIME } from '@/notifications.constants.js'
import {
	NotificationPayloadInvalidError,
	NotificationPublisherMissingError,
	NotificationRecipientsInvalidError,
	NotificationTopicUnknownError,
} from '@/notifications.errors.js'
import type { NotificationSenderRuntime } from '@/notifications.runtime.js'

import { factIdentifier } from '@/delivery/delivery.key.js'
import { fireRealtime } from '@/realtime/realtime.fire.js'
import { normalizeRecipients } from '@/recipients/recipients.normalize.js'
import type { NotificationContact } from '@/recipients/recipients.types.js'
import {
	type AnyTopic,
	isRealtimeOnlyTopic,
	type TopicPayload,
} from '@/topic/topic.define.js'
import { safeParse } from '@/topic/topic.parse.js'

/** What every `send` takes, whoever the topic goes to. */
type NotificationSendBase<T extends AnyTopic> = {
	/**
	 * The person whose action caused it — who invited, who paid; unset or
	 * `null` for none (a job, the system). Kept on the inbox row; a topic
	 * with `notifyActor: false` leaves them out of its recipients.
	 */
	actor_user_id?: string | null
	/**
	 * The fact the notification announces, derived from it — never
	 * `generateId()`, `randomUUID()` or a clock: `eventIdentifier(stay.custody_stay_id)`,
	 * `eventIdentifier(invitation.invitation_id, invitation.updated_at)` for
	 * a resend. Every delivery is keyed by it, so a retried use-case
	 * notifies once.
	 */
	identifier: string
	/** The topic's variables as the use-case has them now — the inbox keeps them. */
	payload: TopicPayload<T>
}

/**
 * The organization and workspace (location) it belongs to: the inbox of a
 * console or a management app lists one organization's rows and filters by
 * workspace, and the person's switches of that organization override their
 * own.
 */
type NotificationSendScope = {
	organization_id?: string | null
	workspace_id?: string | null
}

/** A `'team'` topic's scope: the workspace's team when it names one, else the organization's. */
type NotificationTeamScope =
	| {
			organization_id: string
			workspace_id?: string | null
	  }
	| {
			organization_id?: string | null
			workspace_id: string
	  }

/** A `'listed'` topic's people and contacts — at least one of the two. */
type NotificationListedRecipients =
	| {
			/** Contacts without an account (a sign-in code to an address or a number). */
			recipient_contacts?: readonly NotificationContact[]
			/** The people the fact fixes: the participants of a cancelled event. */
			recipient_user_ids: readonly string[]
	  }
	| {
			recipient_contacts: readonly NotificationContact[]
			recipient_user_ids?: readonly string[]
	  }

type WithoutListed = {
	recipient_contacts?: never
	recipient_user_ids?: never
}

type WithoutGroup = {
	recipients_input?: never
}

type WithoutChannel = {
	channel?: never
}

/** The recipients a topic declares — what decides the rest of its `send`. */
export type TopicRecipientsOf<T> = T extends {
	recipients: infer Recipients
}
	? Recipients
	: never

/**
 * The fields of a `send` that say where it goes, by the topic's
 * `recipients`. A topic of unknown recipients (`AnyTopic`) takes any of
 * them; `send` then checks them against the registered topic.
 */
export type NotificationSendTarget<Recipients> = [
	Recipients,
] extends [
	'team',
]
	? NotificationTeamScope & WithoutListed & WithoutGroup & WithoutChannel
	: [
				Recipients,
			] extends [
				'listed',
			]
		? NotificationListedRecipients &
				NotificationSendScope &
				WithoutGroup &
				WithoutChannel
		: [
					Recipients,
				] extends [
					{
						input: infer Schema extends z.ZodType
						kind: 'recipient_group'
					},
				]
			? {
					/** The group's input: the ids its resolver reads, as its schema takes them. */
					recipients_input: z.input<Schema>
				} & NotificationSendScope &
					WithoutListed &
					WithoutChannel
			: [
						Recipients,
					] extends [
						null,
					]
				? {
						/**
						 * A realtime-only topic's room: `realtimeChannel('chat',
						 * 'conversation', conversation_id)`.
						 */
						channel: string
						workspace_id?: string | null
					} & WithoutListed &
						WithoutGroup
				: Partial<
						{
							channel: string
							recipients_input: Record<string, unknown>
						} & NotificationSendScope & {
								recipient_contacts: readonly NotificationContact[]
								recipient_user_ids: readonly string[]
							}
					>

/**
 * What {@link NotificationService.send} takes besides the topic: the fact,
 * its payload and — by what the topic's `recipients` declares — its scope
 * (`'team'`), its people (`'listed'`), its group's input (a group) or its
 * room (realtime-only).
 */
export type NotificationSendInput<T extends AnyTopic> =
	NotificationSendBase<T> & NotificationSendTarget<TopicRecipientsOf<T>>

/** Every field a `send` may carry, as the service reads them. */
type LooseSendInput = NotificationSendBase<AnyTopic> & {
	channel?: unknown
	organization_id?: unknown
	recipient_contacts?: unknown
	recipient_user_ids?: unknown
	recipients_input?: unknown
	workspace_id?: unknown
}

/**
 * Sends the topics `NotificationsModule.forRoot` registered.
 *
 * `send` checks the call and publishes `NotificationRequested` through the
 * app's publisher (`@turystack/nestjs-events`) — it returns nothing and is
 * never awaited. Inside a `@Transactional()` method the event rides the
 * transaction's outbox and leaves after the commit; a rollback sends
 * nothing. The worker (`NotificationHandler`) resolves the people, applies
 * their preferences and delivers each channel.
 *
 * A realtime-only topic (its only channel is `realtime`, as `chat.typing`)
 * skips all of that: `send(topic, { identifier, channel, payload })`
 * publishes its parsed payload once, to the room `channel` names, best
 * effort — a failure is logged, never thrown — and needs no publisher in
 * the process.
 *
 * Who it goes to is the topic's `recipients`, never the call's: a `'team'`
 * topic takes the scope (`organization_id`, `workspace_id`), a group the
 * group's `recipients_input` (resolved in the worker, after the commit), a
 * `'listed'` topic the `recipient_user_ids` and `recipient_contacts` the
 * fact fixes.
 *
 * @example
 * ```ts
 * // recipients: 'team'
 * this.notificationService.send(custodyStayOverdue, {
 *   identifier: eventIdentifier(stay.custody_stay_id),
 *   payload: { custody_stay_id: stay.custody_stay_id, gear_name: gear.name },
 *   organization_id: stay.organization_id,
 *   workspace_id: stay.workspace_id,
 * })
 * // recipients: eventParticipants (a group)
 * this.notificationService.send(eventRescheduled, {
 *   identifier: eventIdentifier(event.event_id, event.updated_at),
 *   payload: { event_name: event.name },
 *   recipients_input: { event_id: event.event_id },
 *   organization_id: event.organization_id,
 * })
 * // recipients: 'listed'
 * this.notificationService.send(eventCancelled, {
 *   identifier: eventIdentifier(event.event_id),
 *   payload: { event_name: event.name },
 *   recipient_user_ids: participants.map((participant) => participant.user_id),
 *   organization_id: event.organization_id,
 * })
 * ```
 */
@Injectable()
export class NotificationService {
	constructor(
		@Inject(NOTIFICATIONS_RUNTIME)
		private readonly _runtime: NotificationSenderRuntime,
	) {}

	/**
	 * Publishes the notification and returns; nothing is rendered here.
	 * Throws synchronously — nothing published — on a topic `forRoot` did
	 * not register, a missing `identifier`, a payload the topic's schema (or
	 * one of its templates') rejects, or recipients that name nobody; for a
	 * realtime-only topic, recipients given or a channel AppSync refuses;
	 * for any other, a `channel` given or recipients of another form than
	 * the topic's.
	 *
	 * @throws {NotificationTopicUnknownError | NotificationPayloadInvalidError |
	 * NotificationRecipientsInvalidError | NotificationPublisherMissingError}
	 */
	send<T extends AnyTopic>(
		topic: T,
		sendInput: NotificationSendInput<T>,
	): void {
		const input = sendInput as LooseSendInput
		const registered = this._registered(topic)
		const identifier = factIdentifier(registered.id, input.identifier)
		const parsed = safeParse(registered.id, registered.payload, input.payload)

		if (isRealtimeOnlyTopic(registered)) {
			this._sendRealtime(registered, identifier, parsed, input)

			return
		}

		if (input.channel !== undefined) {
			throw new NotificationRecipientsInvalidError(registered.id, 'channel')
		}

		this._assertTemplatesAccept(registered, parsed)

		const workspaceId = this._optionalId(
			registered.id,
			'workspace_id',
			input.workspace_id,
		)
		const organizationId = this._optionalId(
			registered.id,
			'organization_id',
			input.organization_id,
		)
		const recipients = normalizeRecipients(registered, input, {
			organization_id: organizationId,
			workspace_id: workspaceId,
		})
		const actorUserId = this._optionalId(
			registered.id,
			'actor_user_id',
			input.actor_user_id,
		)
		const payload = input.payload as Record<string, unknown>
		const emailHeaders = this._emailHeaders(registered, payload, recipients)
		const whatsAppMetadata = this._whatsAppMetadata(
			registered,
			payload,
			recipients,
		)
		const request: NotificationRequest = {
			actor_user_id: actorUserId,
			...(emailHeaders && {
				email_headers: emailHeaders,
			}),
			identifier,
			organization_id: organizationId,
			// The original payload travels, not the parsed one: the worker parses
			// the same schema, so a transform runs exactly once.
			payload,
			recipients,
			topic: registered.id,
			...(whatsAppMetadata && {
				whatsapp_metadata: whatsAppMetadata,
			}),
			workspace_id: workspaceId,
		}
		const { publish } = this._runtime

		if (!publish) {
			throw new NotificationPublisherMissingError(registered.id)
		}

		publish(request)

		this._runtime.logger.info('notification queued', {
			...(organizationId !== null && {
				organization_id: organizationId,
			}),
			recipients: recipients.kind,
			topic: registered.id,
			...(workspaceId !== null && {
				workspace_id: workspaceId,
			}),
		})
	}

	/**
	 * A realtime-only topic: one event to the room `channel` names,
	 * published now and not awaited — a failure is logged. No recipients:
	 * whoever subscribed to the room hears it.
	 */
	private _sendRealtime(
		topic: AnyTopic,
		identifier: string,
		parsed: unknown,
		input: LooseSendInput,
	): void {
		const recipientsGiven =
			input.recipient_user_ids !== undefined ||
			input.recipient_contacts !== undefined ||
			input.recipients_input !== undefined

		if (recipientsGiven) {
			throw new NotificationRecipientsInvalidError(topic.id, 'realtime_only')
		}

		const workspaceId = this._optionalId(
			topic.id,
			'workspace_id',
			input.workspace_id,
		)

		fireRealtime(
			this._runtime,
			{
				channel: String(input.channel),
				event: {
					audience: topic.audience,
					category: topic.category,
					payload: parsed as Record<string, unknown>,
					topic: topic.id,
					type: 'notification.realtime',
					workspace_id: workspaceId,
				},
			},
			{
				identifier,
				topic: topic.id,
			},
		)
	}

	private _registered(topic: AnyTopic): AnyTopic {
		const id = String(topic?.id)
		const registered = this._runtime.topics.get(id)

		// The same object: another topic under the id is another declaration,
		// and the worker would deliver the registered one.
		if (!registered || registered !== topic) {
			throw new NotificationTopicUnknownError(id)
		}

		return registered
	}

	/**
	 * The payload as each template reads it: a template whose schema refuses
	 * the topic's payload would fail in the worker, after the use-case
	 * returned — it fails here instead, naming the channel.
	 */
	private _assertTemplatesAccept(topic: AnyTopic, payload: unknown): void {
		const schemas: [
			string,
			z.ZodType | undefined,
		][] = [
			[
				'email',
				topic.channels.email?.template.properties,
			],
			[
				'whatsapp',
				topic.channels.whatsapp?.template.properties,
			],
		]

		for (const [channel, schema] of schemas) {
			if (!schema) {
				continue
			}

			try {
				safeParse(topic.id, schema, payload)
			} catch (error) {
				if (error instanceof NotificationPayloadInvalidError) {
					throw new NotificationPayloadInvalidError(
						topic.id,
						error.paths.map((path) => `${channel}.${path}`),
						typeof error.cause === 'string' ? error.cause : undefined,
					)
				}

				throw error
			}
		}
	}

	/** An optional id of the call: a non-blank string, or `null` when unset. */
	private _optionalId(
		topic: string,
		field: 'actor_user_id' | 'organization_id' | 'workspace_id',
		value: unknown,
	): string | null {
		if (value === undefined || value === null) {
			return null
		}

		const usable = typeof value === 'string' && value.trim() !== ''

		if (!usable) {
			throw new NotificationPayloadInvalidError(topic, [
				field,
			])
		}

		return value
	}

	/**
	 * The `EMAIL_HEADERS` contributor's headers, in the caller's context —
	 * a test run's id lives only here. The people are not resolved yet:
	 * `to` holds the contacts' addresses, `locale` the first contact's.
	 */
	private _emailHeaders(
		topic: AnyTopic,
		payload: Record<string, unknown>,
		recipients: NotificationRequestRecipients,
	): Record<string, string> | undefined {
		const template = topic.channels.email?.template
		const contributor = this._runtime.email.headers?.()

		if (!template || !contributor) {
			return undefined
		}

		const contacts = recipients.kind === 'people' ? recipients.contacts : []
		const headers = contributor({
			bcc: [],
			cc: [],
			locale: contacts[0]?.locale ?? '',
			properties: payload,
			template: template.id,
			to: contacts.flatMap((contact) =>
				contact.email
					? [
							contact.email,
						]
					: [],
			),
		})

		return this._strings(topic.id, 'email_headers', headers)
	}

	/** The `WHATSAPP_METADATA` contributor's values, in the caller's context. */
	private _whatsAppMetadata(
		topic: AnyTopic,
		payload: Record<string, unknown>,
		recipients: NotificationRequestRecipients,
	): Record<string, string> | undefined {
		const template = topic.channels.whatsapp?.template
		const contributor = this._runtime.whatsapp.metadata?.()

		if (!template || !contributor) {
			return undefined
		}

		const contact =
			recipients.kind === 'people'
				? recipients.contacts.find((candidate) => candidate.phone !== null)
				: undefined
		const metadata = contributor({
			locale: contact?.locale ?? '',
			properties: payload,
			template: template.id,
			to: contact?.phone ?? '',
		})

		return this._strings(topic.id, 'whatsapp_metadata', metadata)
	}

	/** A contributor's values: strings only, or the call fails naming the key. */
	private _strings(
		topic: string,
		field: string,
		values: Readonly<Record<string, unknown>> | undefined,
	): Record<string, string> | undefined {
		const entries = Object.entries(values ?? {})

		for (const [key, value] of entries) {
			if (typeof value !== 'string') {
				throw new NotificationPayloadInvalidError(topic, [
					`${field}.${/^[A-Za-z_$][\w$-]{0,63}$/.test(key) ? key : '*'}`,
				])
			}
		}

		return entries.length > 0
			? (Object.fromEntries(entries) as Record<string, string>)
			: undefined
	}
}
