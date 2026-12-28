/**
 * What an open inbox hears on its WebSocket channel: something of a topic
 * arrived — refresh the counter, or the list. Never the payload: the app
 * reads the row through the routes, where the person's access is checked.
 */
export type NotificationCreatedRealtimeEvent = {
	audience: string | null
	category: string
	/** The inbox row, when the topic has the inbox. */
	notification_id: string | null
	/** The organization it belongs to; `null` for none. */
	organization_id: string | null
	topic: string
	type: 'notification.created'
	workspace_id: string | null
}

/**
 * What a realtime-only topic (`chat.typing`) publishes: the topic and its
 * payload as the schema parsed it — the event is the whole message, there
 * is no row to read. Sent by `send` itself, never queued.
 */
export type NotificationTopicRealtimeEvent = {
	audience: string | null
	category: string
	payload: Readonly<Record<string, unknown>>
	topic: string
	type: 'notification.realtime'
	workspace_id: string | null
}

/** Any event the lib itself publishes. */
export type NotificationRealtimeEvent =
	| NotificationCreatedRealtimeEvent
	| NotificationTopicRealtimeEvent

/**
 * What any channel carries: an object naming its `type`
 * (`notification.created`, `message.created`). Small — ids, never a
 * message's text: whoever is still subscribed to a room hears it, and the
 * app reads the rest through the API, where access is checked.
 */
export type RealtimeEvent = {
	readonly type: string
} & Readonly<Record<string, unknown>>

/**
 * The longest channel, in segments, the namespace included: AppSync Events
 * takes five.
 */
export const REALTIME_CHANNEL_MAX_SEGMENTS = 5

/** The namespace of the person's own channel (`/user/{user_id}`). */
export const USER_REALTIME_NAMESPACE = 'user'

/** AppSync Events' ceiling on one segment of a channel, in characters. */
export const REALTIME_SEGMENT_MAX_LENGTH = 50

/** What a channel segment may hold: letters, digits and dashes. */
const SEGMENT_PATTERN = /^[A-Za-z0-9-]+$/

/**
 * One value as a channel segment: AppSync Events takes letters, digits
 * and dashes only, so the `_` of a prefixed id becomes `-`
 * (`usr_00Vd…` → `usr-00Vd…`). {@link decodeRealtimeSegment} undoes it.
 */
export function encodeRealtimeSegment(value: string): string {
	return value.replaceAll('_', '-')
}

/**
 * A segment back to the id it encodes (`usr-00Vd…` → `usr_00Vd…`). Exact
 * for the stack's prefixed ids, which hold no dash.
 */
export function decodeRealtimeSegment(segment: string): string {
	return segment.replaceAll('-', '_')
}

/** Whether `channel` is one the lib publishes to and AppSync accepts. */
export function isRealtimeChannel(channel: unknown): channel is string {
	if (typeof channel !== 'string' || !channel.startsWith('/')) {
		return false
	}

	const segments = channel.slice(1).split('/')

	return (
		segments.length <= REALTIME_CHANNEL_MAX_SEGMENTS &&
		segments.every(
			(segment) =>
				segment.length <= REALTIME_SEGMENT_MAX_LENGTH &&
				SEGMENT_PATTERN.test(segment),
		)
	)
}

/**
 * A channel from its segments, each encoded, the first being the
 * namespace: `realtimeChannel('chat', 'conversation',
 * conversation.conversation_id)` → `/chat/conversation/cnv-00Vd…` (the
 * `chat` namespace). The path is AppSync's as it is: nothing is put in
 * front.
 *
 * @throws {Error} on no segment, more than five, or one AppSync refuses.
 */
export function realtimeChannel(...segments: string[]): string {
	const channel = `/${segments.map(encodeRealtimeSegment).join('/')}`

	if (segments.length === 0 || !isRealtimeChannel(channel)) {
		throw new Error(
			`[realtime] ${JSON.stringify(channel)} is no channel — 1 to ${REALTIME_CHANNEL_MAX_SEGMENTS} segments of letters, digits and dashes, ${REALTIME_SEGMENT_MAX_LENGTH} characters at most`,
		)
	}

	return channel
}

/**
 * The person's channel: `/user/{user_id}` in the `user` namespace, the id
 * encoded — only that person may subscribe to it (the authorizer of
 * `/realtime`).
 */
export function userRealtimeChannel(userId: string): string {
	return realtimeChannel(USER_REALTIME_NAMESPACE, userId)
}

/** A channel's namespace: its first segment (`/chat/conversation/cnv-1` → `chat`). */
export function realtimeNamespaceOf(channel: string): string {
	return channel.slice(1).split('/')[0] ?? ''
}

/**
 * Publishes to a WebSocket channel. Implemented by the local realtime
 * outbox here and by the AppSync Events publisher of `/realtime`; provided
 * under `NOTIFICATION_REALTIME_PUBLISHER`. A failure throws; every caller
 * logs it and goes on — realtime only refreshes a screen.
 */
export interface NotificationRealtimePublisher {
	/** `'appsync'`, `'memory'` — logged with every event. */
	readonly name: string
	publish(input: {
		/** The full channel, namespace first: `/user/usr-1`, `/chat/conversation/cnv-1`. */
		channel: string
		event: RealtimeEvent
	}): Promise<void>
}
