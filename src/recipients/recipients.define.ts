import type { Type } from '@nestjs/common'
import type { z } from 'zod'

import { assertDefinitionId } from '@/architecture.registry.js'

/** Where a notification was sent from — what a group resolver may filter by. */
export type NotificationRecipientsScope = {
	organization_id: string | null
	workspace_id: string | null
}

/**
 * The domain's provider behind a recipient group: given the group's input
 * (parsed by its schema) and the notification's scope, the user ids it
 * reaches — read in the worker, after the use-case committed, never in its
 * transaction. A person the app's `NotificationRecipientsPort` does not
 * return is skipped, as for any other id.
 */
export interface NotificationRecipientsResolver<Input = unknown> {
	resolve(
		input: Input,
		scope: NotificationRecipientsScope,
	): Promise<readonly string[]> | readonly string[]
}

/** What {@link defineNotificationRecipients} takes. */
export type NotificationRecipientGroupDefinition<
	Id extends string,
	Schema extends z.ZodType<Record<string, unknown>>,
> = {
	/** `domain.name`, lowercase: `'event.confirmed_participants'`. */
	id: Id
	/** What `send` passes as `recipients_input` — ids, never people. */
	input: Schema
	/**
	 * The domain's provider that resolves it, registered in the domain's
	 * module (`providers: [EventParticipantsRecipients]`). A topic pointing
	 * at a group whose provider no module registers fails the boot of the
	 * process that delivers; one that only sends needs no provider.
	 */
	resolve: Type<NotificationRecipientsResolver<z.output<Schema>>>
}

/** A declared recipient group: what a topic's `recipients` points at. */
export type NotificationRecipientGroup<
	Id extends string = string,
	Schema extends z.ZodType<Record<string, unknown>> = z.ZodType<
		Record<string, unknown>
	>,
> = Readonly<{
	id: Id
	input: Schema
	kind: 'recipient_group'
	resolve: Type<NotificationRecipientsResolver<z.output<Schema>>>
}>

/** A group of any id and input — what a topic holds. */
export type AnyNotificationRecipientGroup = NotificationRecipientGroup<
	string,
	// biome-ignore lint/suspicious/noExplicitAny: a topic holds every group's input type
	any
>

/**
 * Who a topic goes to, declared once on the topic:
 *
 * - `'team'` — the team of the send's workspace when it names one, else of
 *   its organization, through the app's `NotificationRecipientsPort`, less
 *   who does not hold the topic's `permission` when it declares one;
 * - a group (`defineNotificationRecipients`) — the people the domain's
 *   resolver answers for the send's `recipients_input`;
 * - `'listed'` — the people (`recipient_user_ids`) and contacts without an
 *   account (`recipient_contacts`) the send itself lists, when the fact
 *   fixes them (the participants of a cancelled event, a sign-in code).
 */
export type TopicRecipients = 'listed' | 'team' | AnyNotificationRecipientGroup

/**
 * Declares a named recipient group of a domain: the input `send` passes
 * and the provider that turns it into people in the worker.
 *
 * @example
 * ```ts
 * @Injectable()
 * export class EventParticipantsRecipients
 *   implements NotificationRecipientsResolver<{ event_id: string }>
 * {
 *   constructor(private readonly eventParticipantRepository: EventParticipantRepository) {}
 *
 *   async resolve(input: { event_id: string }) {
 *     const participants = await this.eventParticipantRepository.findConfirmed(input.event_id)
 *     return participants.map((participant) => participant.user_id)
 *   }
 * }
 *
 * export const eventParticipants = defineNotificationRecipients({
 *   id: 'event.confirmed_participants',
 *   input: z.object({ event_id: z.string() }),
 *   resolve: EventParticipantsRecipients,
 * })
 * ```
 *
 * @throws {Error} when the id is not `domain.name`, the input is not a zod
 * schema or `resolve` is not a class.
 */
export function defineNotificationRecipients<
	const Id extends string,
	Schema extends z.ZodType<Record<string, unknown>>,
>(
	definition: NotificationRecipientGroupDefinition<Id, Schema>,
): NotificationRecipientGroup<Id, Schema> {
	assertDefinitionId('defineNotificationRecipients', definition.id)

	const hasSchema =
		typeof (
			definition.input as
				| {
						safeParse?: unknown
				  }
				| undefined
		)?.safeParse === 'function'

	if (!hasSchema) {
		throw new Error(
			`[defineNotificationRecipients] '${definition.id}' input must be a zod schema`,
		)
	}

	if (typeof definition.resolve !== 'function') {
		throw new Error(
			`[defineNotificationRecipients] '${definition.id}' resolve must be the provider class that resolves it`,
		)
	}

	return Object.freeze({
		id: definition.id,
		input: definition.input,
		kind: 'recipient_group',
		resolve: definition.resolve,
	})
}

/** Whether a topic's `recipients` is a declared group. */
export function isRecipientGroup(
	value: unknown,
): value is AnyNotificationRecipientGroup {
	return (
		typeof value === 'object' &&
		value !== null &&
		(
			value as {
				kind?: unknown
			}
		).kind === 'recipient_group'
	)
}
