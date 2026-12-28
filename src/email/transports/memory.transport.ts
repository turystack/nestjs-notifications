import type { EmailMessage } from '@/email/email.types.js'
import type {
	EmailTransport,
	EmailTransportResult,
} from '@/email/transports/transport.interface.js'

/** A message the in-memory transport kept, with the id it was given. */
export type CapturedEmail = EmailMessage & {
	messageId: string
}

/**
 * Called with each message the in-memory transport keeps, after it is kept.
 * Awaited before `send` resolves: a listener that throws fails the send with
 * `notifications.transport_failed`.
 */
export type CapturedEmailListener = (
	message: CapturedEmail,
) => Promise<void> | void

/** Options of {@link MemoryEmailTransport}. */
export type MemoryEmailTransportOptions = {
	/**
	 * How many messages `sent` holds: past it, the oldest is forgotten.
	 * Unset, every message is kept — a test's transport.
	 */
	limit?: number
}

/**
 * Keeps every message in `sent` instead of delivering it — the transport of
 * `createNotificationsTestingModule`, and of `NotificationsModule.forRoot` without a sender
 * address (a developer machine, the local E2E target). Read it through
 * `EmailOutbox`.
 */
export class MemoryEmailTransport implements EmailTransport {
	readonly name = 'memory'
	readonly sent: CapturedEmail[] = []
	private readonly _limit: number | undefined
	private readonly _listeners = new Set<CapturedEmailListener>()
	/** Counts every message ever kept, so an id is never reused after `clear`. */
	private _kept = 0

	constructor(options: MemoryEmailTransportOptions = {}) {
		const { limit } = options
		const validLimit =
			limit === undefined || (Number.isInteger(limit) && limit > 0)

		if (!validLimit) {
			throw new Error(
				'[MemoryEmailTransport] limit must be a positive integer when set',
			)
		}

		this._limit = limit
	}

	async send(message: EmailMessage): Promise<EmailTransportResult> {
		this._kept += 1

		const messageId = `memory-${this._kept}`
		const captured: CapturedEmail = {
			...message,
			messageId,
		}

		this.sent.push(captured)

		if (this._limit !== undefined && this.sent.length > this._limit) {
			this.sent.splice(0, this.sent.length - this._limit)
		}

		for (const listener of [
			...this._listeners,
		]) {
			await listener(captured)
		}

		return {
			messageId,
		}
	}

	/**
	 * Calls `listener` with every message kept from now on; returns the
	 * function that stops it.
	 */
	subscribe(listener: CapturedEmailListener): () => void {
		this._listeners.add(listener)

		return () => {
			this._listeners.delete(listener)
		}
	}

	/** Forgets every captured message; listeners stay. */
	clear(): void {
		this.sent.length = 0
	}
}
