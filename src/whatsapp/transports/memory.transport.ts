import type {
	WhatsAppTransport,
	WhatsAppTransportResult,
} from '@/whatsapp/transports/transport.interface.js'
import type { WhatsAppMessage } from '@/whatsapp/whatsapp.types.js'

/** A WhatsApp message the local inbox kept, with the id it was given. */
export type CapturedWhatsApp = WhatsAppMessage & {
	messageId: string
}

/**
 * Called with each message the local inbox keeps, after it is kept.
 * Awaited before `send` resolves: a listener that throws fails the send
 * with `notifications.transport_failed`.
 */
export type CapturedWhatsAppListener = (
	message: CapturedWhatsApp,
) => Promise<void> | void

/** Options of {@link MemoryWhatsAppTransport}. */
export type MemoryWhatsAppTransportOptions = {
	/**
	 * How many messages `sent` holds: past it, the oldest is forgotten.
	 * Unset, every message is kept — a test's transport.
	 */
	limit?: number
}

/**
 * The local inbox: keeps every WhatsApp message in `sent` instead of calling
 * Meta — the transport of `WHATSAPP_DELIVERY=local` (the default) and of
 * `createNotificationsTestingModule`. Read it through `WhatsAppOutbox`.
 */
export class MemoryWhatsAppTransport implements WhatsAppTransport {
	readonly name = 'memory'
	readonly sent: CapturedWhatsApp[] = []
	private readonly _limit: number | undefined
	private readonly _listeners = new Set<CapturedWhatsAppListener>()
	/** Counts every message ever kept, so an id is never reused after `clear`. */
	private _kept = 0

	constructor(options: MemoryWhatsAppTransportOptions = {}) {
		const { limit } = options
		const validLimit =
			limit === undefined || (Number.isInteger(limit) && limit > 0)

		if (!validLimit) {
			throw new Error(
				'[MemoryWhatsAppTransport] limit must be a positive integer when set',
			)
		}

		this._limit = limit
	}

	async send(message: WhatsAppMessage): Promise<WhatsAppTransportResult> {
		this._kept += 1

		const messageId = `memory-${this._kept}`
		const captured: CapturedWhatsApp = {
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
	subscribe(listener: CapturedWhatsAppListener): () => void {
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
