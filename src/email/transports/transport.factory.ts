import type { EmailTransportOptions } from '@/email/email.types.js'
import { MemoryEmailTransport } from '@/email/transports/memory.transport.js'
import { SesTransport } from '@/email/transports/ses.transport.js'
import { SmtpTransport } from '@/email/transports/smtp.transport.js'
import type { EmailTransport } from '@/email/transports/transport.interface.js'

const KINDS = [
	'ses',
	'smtp',
	'custom',
] as const

/**
 * The sender of a message kept in memory when the module has no sender
 * address and the call names none: `localhost` never resolves to a mailbox.
 */
export const MEMORY_SENDER = 'no-reply@localhost'

/**
 * How many messages the in-memory transport of `forRoot` holds — a long
 * local process must not grow without bound. A reader that needs every
 * message `subscribe`s to `EmailOutbox`.
 */
export const MEMORY_TRANSPORT_LIMIT = 1000

/** The transport, and whether the module built it (and so closes it). */
export type CreatedTransport = {
	owned: boolean
	transport: EmailTransport
}

/** What the module runs on: the transport and the default sender. */
export type ModuleTransport = CreatedTransport & {
	from: string
	/** No sender address: the transport keeps messages instead of delivering. */
	isInMemory: boolean
}

/**
 * Checks that `options` names exactly one known transport. A key set to
 * `undefined` counts as absent, so `{ ses: undefined, smtp: {...} }` is SMTP.
 *
 * @throws {Error} on an unknown key, or on none or several kinds set.
 */
export function assertEmailTransportOptions(
	options: EmailTransportOptions,
): void {
	const record = options as Record<string, unknown>
	const unknown = Object.keys(record).filter(
		(key) => !(KINDS as readonly string[]).includes(key),
	)

	if (unknown.length > 0) {
		throw new Error(
			`[NotificationsModule] transport has unknown key(s) ${unknown.join(', ')} — use ses, smtp or custom`,
		)
	}

	const kinds = KINDS.filter((kind) => record[kind] !== undefined)

	if (kinds.length !== 1) {
		throw new Error(
			`[NotificationsModule] transport takes exactly one of ses, smtp or custom — got ${kinds.length === 0 ? 'none' : kinds.join(', ')}`,
		)
	}
}

/**
 * Builds the one transport `options` names.
 *
 * @throws {Error} as {@link assertEmailTransportOptions}, or when the
 * transport's package is not installed.
 */
export async function createEmailTransport(
	options: EmailTransportOptions,
): Promise<CreatedTransport> {
	assertEmailTransportOptions(options)

	if ('custom' in options && options.custom) {
		return {
			owned: false,
			transport: options.custom,
		}
	}

	if ('smtp' in options && options.smtp) {
		return {
			owned: true,
			transport: await SmtpTransport.create(options.smtp),
		}
	}

	return {
		owned: true,
		transport: await SesTransport.create(
			(
				options as Extract<
					EmailTransportOptions,
					{
						ses: unknown
					}
				>
			).ses,
		),
	}
}

/**
 * The transport of `NotificationsModule.forRoot`, chosen by the sender address:
 *
 * - with `from`, the one `transport` names — SES when `transport` is unset;
 * - without `from` (unset or blank: `EMAIL_FROM` absent), a bounded
 *   {@link MemoryEmailTransport}, whatever `transport` names: nothing leaves the
 *   process, and every message is still rendered. `transport` is checked
 *   all the same, so a typo fails the developer's boot before the stage's.
 */
export async function createModuleTransport(
	from: string | undefined,
	transport: EmailTransportOptions | undefined,
): Promise<ModuleTransport> {
	const sender = from?.trim()

	if (!sender) {
		if (transport) {
			assertEmailTransportOptions(transport)
		}

		return {
			from: MEMORY_SENDER,
			isInMemory: true,
			owned: false,
			transport: new MemoryEmailTransport({
				limit: MEMORY_TRANSPORT_LIMIT,
			}),
		}
	}

	return {
		...(await createEmailTransport(
			transport ?? {
				ses: {},
			},
		)),
		from: sender,
		isInMemory: false,
	}
}
