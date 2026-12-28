import { Inject, Injectable } from '@nestjs/common'

import { NOTIFICATIONS_RUNTIME } from '@/notifications.constants.js'
import type { NotificationsRuntime } from '@/notifications.runtime.js'

import {
	type CapturedEmail,
	type CapturedEmailListener,
	MemoryEmailTransport,
} from '@/email/transports/memory.transport.js'

/** `ana@acme.com` of `'Ana <ana@Acme.com>'`: the mailbox, trimmed and lowercased. */
function mailboxOf(address: string): string {
	const bare = /<([^>]*)>/.exec(address)?.[1] ?? address

	return bare.trim().toLowerCase()
}

/**
 * What the in-memory transport kept — the reader of the messages a process
 * without a sender address rendered instead of delivering (`forRoot`
 * without `from`, or `createNotificationsTestingModule`). Where the app's transport
 * is SES, SMTP or a custom one, it holds nothing: `isInMemory` is `false`,
 * the lists are empty and `subscribe` never calls back.
 *
 * Each message is the rendered one: `subject`, `html`, `text`, `to`, `cc`,
 * `bcc`, `headers` (the call's and the `EMAIL_HEADERS` contributor's),
 * `locale` (resolved), `template`, `from` and `messageId`.
 *
 * @example
 * ```ts
 * const stop = emailOutbox.subscribe((message) => received.push(message))
 * emailOutbox.messagesTo('ana@acme.com').at(-1)?.subject
 * ```
 */
@Injectable()
export class EmailOutbox {
	private readonly _memory: MemoryEmailTransport | undefined

	constructor(
		@Inject(NOTIFICATIONS_RUNTIME)
		runtime: NotificationsRuntime,
	) {
		this._memory =
			runtime.email.transport instanceof MemoryEmailTransport
				? runtime.email.transport
				: undefined
	}

	/** Whether messages are kept in memory instead of delivered. */
	get isInMemory(): boolean {
		return this._memory !== undefined
	}

	/**
	 * Every message still kept, oldest first — a copy. `forRoot` keeps the
	 * most recent 1000; `subscribe` sees every one.
	 */
	messages(): CapturedEmail[] {
		return [
			...(this._memory?.sent ?? []),
		]
	}

	/**
	 * The messages to an address — in `to`, `cc` or `bcc` — oldest first.
	 * The mailbox is compared trimmed and lowercased, so `'Ana
	 * <ANA@acme.com>'` matches `ana@acme.com`.
	 */
	messagesTo(address: string): CapturedEmail[] {
		const wanted = mailboxOf(address)

		return this.messages().filter((message) =>
			[
				...message.to,
				...message.cc,
				...message.bcc,
			].some((recipient) => mailboxOf(recipient) === wanted),
		)
	}

	/**
	 * Calls `listener` with each message kept from now on, before the send
	 * resolves (a listener that throws fails it with `notifications.transport_failed`);
	 * returns the function that stops it. Never calls back when nothing is
	 * kept in memory.
	 */
	subscribe(listener: CapturedEmailListener): () => void {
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
