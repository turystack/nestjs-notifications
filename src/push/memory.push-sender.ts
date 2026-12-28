import type {
	NotificationPushMessage,
	NotificationPushResult,
	NotificationPushSender,
} from '@/push/push.types.js'

/** A push the local outbox kept, with the id it was given. */
export type CapturedPush = NotificationPushMessage & {
	messageId: string
}

/**
 * Called with each push the local outbox keeps, after it is kept; awaited
 * before `send` resolves, so a listener that throws fails the delivery.
 */
export type CapturedPushListener = (push: CapturedPush) => Promise<void> | void

/**
 * The local push outbox: keeps every push in `sent` instead of calling APNs
 * or FCM — the sender of an app without push credentials and of
 * `/testing`. A token listed in `invalidTokens` answers `invalid_token`, as
 * a provider does for an uninstalled app.
 */
export class MemoryNotificationPushSender implements NotificationPushSender {
	readonly name = 'memory'
	readonly sent: CapturedPush[] = []
	/** Tokens a provider would refuse for good. */
	readonly invalidTokens = new Set<string>()
	private readonly _listeners = new Set<CapturedPushListener>()
	/** Counts every push ever kept, so an id is never reused after `clear`. */
	private _kept = 0

	async send(
		message: NotificationPushMessage,
	): Promise<NotificationPushResult> {
		if (this.invalidTokens.has(message.device.token)) {
			return {
				outcome: 'invalid_token',
				reason: 'Unregistered',
			}
		}

		this._kept += 1

		const captured: CapturedPush = {
			...message,
			messageId: `memory-${this._kept}`,
		}

		this.sent.push(captured)

		for (const listener of [
			...this._listeners,
		]) {
			await listener(captured)
		}

		return {
			outcome: 'sent',
			provider_message_id: captured.messageId,
		}
	}

	/** Calls `listener` with every push kept from now on; returns the function that stops it. */
	subscribe(listener: CapturedPushListener): () => void {
		this._listeners.add(listener)

		return () => {
			this._listeners.delete(listener)
		}
	}

	/** Forgets every kept push; listeners and invalid tokens stay. */
	clear(): void {
		this.sent.length = 0
	}
}
