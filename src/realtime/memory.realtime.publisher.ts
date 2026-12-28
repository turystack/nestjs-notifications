import type {
	NotificationRealtimePublisher,
	RealtimeEvent,
} from '@/realtime/realtime.publisher.js'

/** An event the local realtime outbox kept, with the channel it went to. */
export type CapturedRealtimeEvent = {
	channel: string
	event: RealtimeEvent
}

/**
 * The local realtime outbox: keeps every event in `published` instead of
 * calling AppSync Events — the publisher of an app without a realtime
 * endpoint and of `/testing`.
 */
export class MemoryNotificationRealtimePublisher
	implements NotificationRealtimePublisher
{
	readonly name = 'memory'
	readonly published: CapturedRealtimeEvent[] = []

	async publish(input: {
		channel: string
		event: RealtimeEvent
	}): Promise<void> {
		this.published.push({
			channel: input.channel,
			event: {
				...input.event,
			},
		})
	}

	/** The events published to a channel, oldest first. */
	publishedTo(channel: string): CapturedRealtimeEvent[] {
		return this.published.filter((captured) => captured.channel === channel)
	}

	/** Forgets every kept event. */
	clear(): void {
		this.published.length = 0
	}
}
