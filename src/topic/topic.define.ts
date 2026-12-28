import type { I18nTranslator } from '@turystack/nestjs-i18n'
import type { z } from 'zod'

import {
	assertDefinitionId,
	recordTopicArchitecture,
} from '@/architecture.registry.js'

import type { AnyEmailTemplate } from '@/email/email.define.js'
import {
	isRecipientGroup,
	type TopicRecipients,
} from '@/recipients/recipients.define.js'
import type { AnyWhatsAppTemplate } from '@/whatsapp/whatsapp.define.js'

/**
 * What a topic's `push` returns for one person: the title and body the
 * phone shows, and the app path a tap opens (`/custody/stays/cst_1`).
 */
export type TopicPushContent = {
	body: string
	/** The path the app opens on a tap; unset, the app's home. */
	open?: string
	title: string
}

/**
 * Builds a push for one person: `translate` is the strict `t` of the
 * person's locale (`nestjs-i18n`), `payload` the topic's, as its schema
 * parsed it.
 */
export type TopicPush<Payload> = (
	translate: I18nTranslator,
	payload: Payload,
) => TopicPushContent

/**
 * The channels a topic goes out on. A channel left out is never sent —
 * a chat message is only a push; a billing alert, the inbox and an e-mail.
 */
export type TopicChannels<Payload> = {
	/**
	 * An e-mail per person with an address. The template reads the topic's
	 * payload: its `properties` schema, when set, must accept it — `send`
	 * checks it.
	 */
	email?: {
		template: AnyEmailTemplate
	}
	/** One row per person in the in-app inbox — one fact, one row. */
	inApp?: boolean
	/** A push to each active device of each person. */
	push?: TopicPush<Payload>
	/**
	 * Tells the person's open inbox (the WebSocket channel `/user/{user_id}`)
	 * that something arrived, so it refreshes its counter. As the only
	 * channel (`chat.typing`), the topic is realtime-only: `send` publishes
	 * the payload once, to the room its `channel` names, never through the
	 * queue.
	 */
	realtime?: boolean
	/** A WhatsApp template message per person with a number. */
	whatsapp?: {
		template: AnyWhatsAppTemplate
	}
}

/** What {@link defineTopic} takes. */
export type TopicDefinition<
	Id extends string,
	Schema extends z.ZodType<Record<string, unknown>>,
	Recipients extends TopicRecipients | undefined = TopicRecipients | undefined,
> = {
	/** The app that shows it (`'member'`, `'console'`); unset, every app. */
	audience?: string
	/** Groups topics in the preferences: one switch per category and channel. */
	category: string
	channels: TopicChannels<z.output<Schema>>
	/** `domain.name`, lowercase: `'custody.stay_received'`. */
	id: Id
	/**
	 * Sent whatever the person chose — security, billing. Default `false`:
	 * the preferences apply.
	 */
	mandatory?: boolean
	/**
	 * Whether the person whose action caused it (`actor_user_id` of the send)
	 * is notified too, when the recipients resolve to them. Default `true`;
	 * `false` — who confirmed a booking is not told they did.
	 */
	notifyActor?: boolean
	/** The variables of the notification — what the inbox keeps and never rereads. */
	payload: Schema
	/**
	 * Who it goes to (`'team'`, `'listed'` or a group declared with
	 * `defineNotificationRecipients`): it sets what `send` takes. Required
	 * on every topic but a realtime-only one, which has no recipients.
	 */
	recipients?: Recipients
	/**
	 * Only on a `'team'` topic: the permission key (`'console:payout.read'`)
	 * a member of the team must hold to be notified. The app's
	 * `NotificationRecipientsPort` answers who holds it on delivery, and the
	 * preferences show the topic only to who holds it. Unset, the whole team.
	 */
	permission?: [
		Recipients,
	] extends [
		'team',
	]
		? string
		: undefined
}

/** A declared topic: what `send` takes and `forRoot({ topics })` registers. */
export type Topic<
	Id extends string = string,
	Schema extends z.ZodType<Record<string, unknown>> = z.ZodType<
		Record<string, unknown>
	>,
	Recipients extends TopicRecipients | null = TopicRecipients | null,
> = Readonly<{
	audience: string | null
	category: string
	channels: Readonly<TopicChannels<z.output<Schema>>>
	id: Id
	kind: 'topic'
	mandatory: boolean
	notifyActor: boolean
	payload: Schema
	/** What a member of the team must hold; `null`, the whole team or no `'team'` topic. */
	permission: string | null
	/** `null` only on a realtime-only topic. */
	recipients: Recipients
}>

/** A topic of any id, payload and recipients — what the registry holds. */
// biome-ignore lint/suspicious/noExplicitAny: a registry holds every payload type
export type AnyTopic = Topic<string, any, TopicRecipients | null>

/** The payload `send` takes for a topic — its schema's input. */
export type TopicPayload<T> =
	// biome-ignore lint/suspicious/noExplicitAny: only the schema is read
	T extends Topic<string, infer Schema, any> ? z.input<Schema> : never

/** The channel names a topic declares, as the architecture document lists them. */
export function topicChannelNames(
	// biome-ignore lint/suspicious/noExplicitAny: only which channels are set is read
	channels: TopicChannels<any>,
): string[] {
	return [
		...(channels.inApp
			? [
					'in_app',
				]
			: []),
		...(channels.email
			? [
					'email',
				]
			: []),
		...(channels.whatsapp
			? [
					'whatsapp',
				]
			: []),
		...(channels.push
			? [
					'push',
				]
			: []),
		...(channels.realtime
			? [
					'realtime',
				]
			: []),
	]
}

/**
 * Whether the topic's only channel is `realtime` (`chat.typing`): `send`
 * then publishes once itself, to the room its `channel` names — no
 * recipients, no event, no outbox, no worker — and the event carries the
 * payload.
 */
export function isRealtimeOnlyTopic(
	topic: Pick<AnyTopic, 'channels'>,
): boolean {
	const channels = topicChannelNames(topic.channels)

	return channels.length === 1 && channels[0] === 'realtime'
}

/** A category: lowercase, like a topic id's segments (`custody`, `billing_alerts`). */
const CATEGORY_PATTERN = /^[a-z][a-z0-9_-]*$/

/** A permission key as `@turystack/nestjs-access` reads it: `subject:action`. */
const PERMISSION_PATTERN = /^[^\s:]+:[^\s:]+$/

function assertChannels(id: string, channels: unknown): void {
	const isObject = typeof channels === 'object' && channels !== null

	if (!isObject) {
		throw new Error(`[defineTopic] '${id}' needs channels`)
	}

	const declared = topicChannelNames(channels as TopicChannels<unknown>)

	if (declared.length === 0) {
		throw new Error(
			`[defineTopic] '${id}' declares no channel — set at least one of inApp, email, whatsapp, push, realtime`,
		)
	}

	const { email, push, whatsapp } = channels as TopicChannels<unknown>
	const emailIsTemplate =
		email === undefined || email.template?.channel === 'email'

	if (!emailIsTemplate) {
		throw new Error(
			`[defineTopic] '${id}' email.template must be declared with defineEmail`,
		)
	}

	const whatsAppIsTemplate =
		whatsapp === undefined || whatsapp.template?.channel === 'whatsapp'

	if (!whatsAppIsTemplate) {
		throw new Error(
			`[defineTopic] '${id}' whatsapp.template must be declared with defineWhatsApp`,
		)
	}

	if (push !== undefined && typeof push !== 'function') {
		throw new Error(
			`[defineTopic] '${id}' push must be (translate, payload) => ({ title, body, open })`,
		)
	}
}

/**
 * The recipients a topic declares: required on a queued topic (`send`
 * takes nothing else to know who it goes to), refused on a realtime-only
 * one (whoever subscribed to the room hears it).
 */
function recipientsOf(definition: {
	// biome-ignore lint/suspicious/noExplicitAny: only which channels are set is read
	channels: TopicChannels<any>
	id: string
	recipients?: unknown
}): TopicRecipients | null {
	const { id, recipients } = definition

	if (isRealtimeOnlyTopic(definition)) {
		if (recipients !== undefined) {
			throw new Error(
				`[defineTopic] '${id}' is realtime-only and has no recipients — whoever subscribed to its channel hears it`,
			)
		}

		return null
	}

	const valid =
		recipients === 'team' ||
		recipients === 'listed' ||
		isRecipientGroup(recipients)

	if (!valid) {
		throw new Error(
			`[defineTopic] '${id}' recipients must be 'team', 'listed' or a group declared with defineNotificationRecipients`,
		)
	}

	return recipients
}

/**
 * The permission a `'team'` topic asks for; refused on every other form,
 * whose people are already named one by one.
 */
function permissionOf(
	id: string,
	recipients: TopicRecipients | null,
	permission: unknown,
): string | null {
	if (permission === undefined) {
		return null
	}

	if (recipients !== 'team') {
		throw new Error(
			`[defineTopic] '${id}' permission is only for a topic whose recipients are 'team'`,
		)
	}

	const isKey =
		typeof permission === 'string' && PERMISSION_PATTERN.test(permission)

	if (!isKey) {
		throw new Error(
			`[defineTopic] '${id}' permission '${String(permission)}' must be a permission key — e.g. 'console:payout.read'`,
		)
	}

	return permission
}

/**
 * Declares one notification topic: its payload (zod) and the channels it
 * goes out on. Register it in `NotificationsModule.forRoot({ topics })` of
 * the API (which sends) and the workers (which deliver).
 *
 * @example
 * ```ts
 * export const custodyStayReceived = defineTopic({
 *   id: 'custody.stay_received',
 *   category: 'custody',
 *   audience: 'member',
 *   recipients: 'listed',
 *   payload: z.object({ custody_stay_id: z.string(), gear_name: z.string() }),
 *   channels: {
 *     inApp: true,
 *     email: { template: custodyStayReceivedEmail },
 *     push: (translate, payload) => ({
 *       title: translate('custody.stay_received.title'),
 *       body: payload.gear_name,
 *       open: `/custody/stays/${payload.custody_stay_id}`,
 *     }),
 *   },
 * })
 * ```
 *
 * @throws {Error} when the id is not `domain.name`, the category is not
 * lowercase, there is no channel, a channel is not what it should be, or
 * the recipients are missing (or set on a realtime-only topic), or
 * `permission` is no key or is set on a topic that is not the team's.
 */
export function defineTopic<
	const Id extends string,
	Schema extends z.ZodType<Record<string, unknown>>,
	const Recipients extends TopicRecipients | undefined = undefined,
>(
	definition: TopicDefinition<Id, Schema, Recipients>,
): Topic<Id, Schema, Recipients extends TopicRecipients ? Recipients : null> {
	assertDefinitionId('defineTopic', definition.id)

	const validCategory =
		typeof definition.category === 'string' &&
		CATEGORY_PATTERN.test(definition.category)

	if (!validCategory) {
		throw new Error(
			`[defineTopic] '${definition.id}' category '${String(definition.category)}' must be lowercase — e.g. 'custody'`,
		)
	}

	const hasSchema =
		typeof (
			definition.payload as
				| {
						safeParse?: unknown
				  }
				| undefined
		)?.safeParse === 'function'

	if (!hasSchema) {
		throw new Error(
			`[defineTopic] '${definition.id}' payload must be a zod schema`,
		)
	}

	assertChannels(definition.id, definition.channels)

	const recipients = recipientsOf(definition)
	const permission = permissionOf(
		definition.id,
		recipients,
		definition.permission,
	)

	const topic = Object.freeze({
		audience: definition.audience ?? null,
		category: definition.category,
		channels: Object.freeze({
			...definition.channels,
		}),
		id: definition.id,
		kind: 'topic',
		mandatory: definition.mandatory ?? false,
		notifyActor: definition.notifyActor ?? true,
		payload: definition.payload,
		permission,
		recipients,
	}) as Topic<
		Id,
		Schema,
		Recipients extends TopicRecipients ? Recipients : null
	>

	recordTopicArchitecture({
		audience: topic.audience,
		category: topic.category,
		channels: topicChannelNames(topic.channels),
		delivery: isRealtimeOnlyTopic(topic) ? 'realtime-only' : 'queued',
		id: topic.id,
		mandatory: topic.mandatory,
		permission: topic.permission,
		recipients:
			recipients === null
				? null
				: isRecipientGroup(recipients)
					? recipients.id
					: recipients,
		templates: {
			...(topic.channels.email && {
				email: topic.channels.email.template.id,
			}),
			...(topic.channels.whatsapp && {
				whatsapp: topic.channels.whatsapp.template.id,
			}),
		},
	})

	return topic
}
