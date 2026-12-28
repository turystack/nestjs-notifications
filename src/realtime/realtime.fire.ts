import { NotificationRealtimeChannelInvalidError } from '@/notifications.errors.js'
import type { NotificationSenderRuntime } from '@/notifications.runtime.js'

import {
	isRealtimeChannel,
	type RealtimeEvent,
} from '@/realtime/realtime.publisher.js'

/**
 * Publishes one event and returns at once: the publish is not awaited, and
 * its failure — a rejection, or a publisher that throws — is logged
 * (`realtime publish failed`, with `fields`), never thrown. Realtime only
 * refreshes a screen; the caller's work is done. A Lambda still waits for
 * it before it freezes, through the publisher's `flush`. The channel and the
 * event are checked first, synchronously: a bad one is the caller's bug.
 *
 * @throws {NotificationRealtimeChannelInvalidError} on a channel AppSync
 * refuses or an event without a `type`.
 */
export function fireRealtime(
	runtime: Pick<NotificationSenderRuntime, 'logger' | 'stores' | 'track'>,
	input: {
		channel: string
		event: RealtimeEvent
	},
	fields: Record<string, unknown> = {},
): void {
	const hasType =
		typeof input.event === 'object' &&
		input.event !== null &&
		typeof input.event.type === 'string' &&
		input.event.type !== ''

	if (!isRealtimeChannel(input.channel) || !hasType) {
		throw new NotificationRealtimeChannelInvalidError(String(input.channel))
	}

	let publisher = 'unknown'
	const failed = (error: unknown) => {
		runtime.logger.error('realtime publish failed', {
			...fields,
			cause: error instanceof Error ? error.name : 'unknown',
			channel: input.channel,
			publisher,
			type: input.event.type,
		})
	}

	try {
		const realtime = runtime.stores().realtime

		publisher = realtime.name

		const sending = realtime.publish(input).catch(failed)

		runtime.track?.(sending)
	} catch (error) {
		failed(error)
	}
}
