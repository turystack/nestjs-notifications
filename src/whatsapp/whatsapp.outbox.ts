import { Inject, Injectable } from '@nestjs/common'

import { NOTIFICATIONS_RUNTIME } from '@/notifications.constants.js'
import type { NotificationsRuntime } from '@/notifications.runtime.js'

import {
	type CapturedWhatsApp,
	type CapturedWhatsAppListener,
	MemoryWhatsAppTransport,
} from '@/whatsapp/transports/memory.transport.js'
import { toWhatsAppNumber } from '@/whatsapp/whatsapp.phone.js'

/**
 * The local inbox of WhatsApp: what a process with `WHATSAPP_DELIVERY=local`
 * (the default) kept instead of calling Meta, or `createNotificationsTestingModule`
 * kept. With `meta` it holds nothing: `isInMemory` is `false`, the lists are
 * empty and `subscribe` never calls back.
 *
 * Each message is what Meta would have received — `name`, `language`,
 * `components`, `to` — with `template`, `locale`, `metadata` (the
 * `WHATSAPP_METADATA` contributor's) and `messageId`.
 *
 * @example
 * ```ts
 * whatsAppOutbox.messagesTo('+55 11 98765-4321').at(-1)?.components
 * ```
 */
@Injectable()
export class WhatsAppOutbox {
	private readonly _memory: MemoryWhatsAppTransport | undefined

	constructor(
		@Inject(NOTIFICATIONS_RUNTIME)
		runtime: NotificationsRuntime,
	) {
		const transport = runtime.whatsapp.transport

		this._memory =
			transport instanceof MemoryWhatsAppTransport ? transport : undefined
	}

	/** Whether messages are kept in memory instead of sent to Meta. */
	get isInMemory(): boolean {
		return this._memory !== undefined
	}

	/**
	 * Every message still kept, oldest first — a copy. `forRoot` keeps the
	 * most recent 1000; `subscribe` sees every one.
	 */
	messages(): CapturedWhatsApp[] {
		return [
			...(this._memory?.sent ?? []),
		]
	}

	/**
	 * The messages to a number, oldest first. The number is compared by its
	 * digits, so `'+55 (11) 98765-4321'` matches `'5511987654321'`.
	 */
	messagesTo(number: string): CapturedWhatsApp[] {
		const wanted = toWhatsAppNumber(number)

		if (wanted === undefined) {
			return []
		}

		return this.messages().filter((message) => message.to === wanted)
	}

	/**
	 * Calls `listener` with each message kept from now on, before the send
	 * resolves (a listener that throws fails it with
	 * `notifications.transport_failed`); returns the function that stops it.
	 * Never calls back when nothing is kept in memory.
	 */
	subscribe(listener: CapturedWhatsAppListener): () => void {
		if (!this._memory) {
			return () => undefined
		}

		return this._memory.subscribe(listener)
	}

	/** Forgets every kept message; subscriptions stay. */
	clear(): void {
		this._memory?.clear()
	}
}
