import type { EmailMessage } from '@/email/email.types.js'

/** What a transport reports back. */
export type EmailTransportResult = {
	/** The provider's id, when it gives one. */
	messageId?: string
}

/**
 * Delivers one rendered message. A failure throws; the service wraps it as
 * `notifications.transport_failed`, keeping only {@link transportErrorCode}.
 */
export interface EmailTransport {
	/** `'ses'`, `'smtp'`, `'memory'` — logged with every message. */
	readonly name: string
	send(message: EmailMessage): Promise<EmailTransportResult>
	/** Releases pooled connections on shutdown. */
	close?(): Promise<void> | void
}

/**
 * The provider's code for a failure — SES's error `name`
 * (`MessageRejected`), nodemailer's `code` (`ECONNECTION`, `EAUTH`). Never
 * the message: a provider's free text can echo the message it refused, and
 * the message can carry a secret (a sign-in code in the subject).
 */
export function transportErrorCode(error: unknown): string | undefined {
	if (!error || typeof error !== 'object') {
		return undefined
	}

	const { code, name } = error as {
		code?: unknown
		name?: unknown
	}

	if (typeof code === 'string' && code.length > 0) {
		return code
	}

	if (typeof name === 'string' && name.length > 0 && name !== 'Error') {
		return name
	}

	return undefined
}
