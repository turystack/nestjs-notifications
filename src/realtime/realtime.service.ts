import { Inject, Injectable } from '@nestjs/common'

import { NOTIFICATIONS_RUNTIME } from '@/notifications.constants.js'
import type { NotificationSenderRuntime } from '@/notifications.runtime.js'

import { fireRealtime } from '@/realtime/realtime.fire.js'
import type { RealtimeEvent } from '@/realtime/realtime.publisher.js'

/**
 * Publishes a realtime event that is no notification — `message.created`
 * to a conversation's room — through the app's realtime publisher (AppSync
 * Events, or the local outbox). Global, next to `NotificationService`.
 *
 * @example
 * ```ts
 * this.realtimeService.publish(
 *   realtimeChannel('chat', 'conversation', message.conversation_id),
 *   { type: 'message.created', conversation_id: message.conversation_id, message_id: message.message_id },
 * )
 * ```
 */
@Injectable()
export class RealtimeService {
	constructor(
		@Inject(NOTIFICATIONS_RUNTIME)
		private readonly _runtime: NotificationSenderRuntime,
	) {}

	/**
	 * Publishes and returns — never awaited, never throwing for the
	 * publisher: a failure is logged (`realtime publish failed`). A Lambda
	 * waits for it before it freezes, given a `PublisherService`. The event
	 * carries ids, never a message's text: anyone still subscribed to the
	 * room hears it, and the app reads the rest through the API.
	 *
	 * @throws {NotificationRealtimeChannelInvalidError} on a channel AppSync
	 * refuses (build it with `realtimeChannel(…)`) or an event without a
	 * `type`.
	 */
	publish(channel: string, event: RealtimeEvent): void {
		fireRealtime(this._runtime, {
			channel,
			event,
		})
	}
}
