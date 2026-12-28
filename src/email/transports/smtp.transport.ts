import type { EmailMessage, SmtpTransportOptions } from '@/email/email.types.js'
import type {
	EmailTransport,
	EmailTransportResult,
} from '@/email/transports/transport.interface.js'

/** The part of a nodemailer transporter this transport calls. */
export type SmtpTransporterLike = {
	close(): void
	sendMail(mail: SmtpMail): Promise<{
		messageId?: string
	}>
}

/** The nodemailer message this transport sends. */
export type SmtpMail = {
	bcc?: string[]
	cc?: string[]
	from: string
	headers?: Record<string, string>
	html: string
	replyTo?: string[]
	subject: string
	text: string
	to: string[]
}

/** The nodemailer message for one rendered message. */
export function toSmtpMail(message: EmailMessage): SmtpMail {
	return {
		...(message.bcc.length > 0 && {
			bcc: [
				...message.bcc,
			],
		}),
		...(message.cc.length > 0 && {
			cc: [
				...message.cc,
			],
		}),
		from: message.from,
		...(Object.keys(message.headers).length > 0 && {
			headers: {
				...message.headers,
			},
		}),
		html: message.html,
		...(message.replyTo.length > 0 && {
			replyTo: [
				...message.replyTo,
			],
		}),
		subject: message.subject,
		text: message.text,
		to: [
			...message.to,
		],
	}
}

/**
 * How long a silent server is waited for, under the 60 s a delivery is held:
 * nodemailer's own ten minutes would let another worker send it meanwhile.
 */
const SMTP_TIMEOUTS = {
	connectionTimeout: 10_000,
	greetingTimeout: 10_000,
	socketTimeout: 20_000,
}

/** Sends over SMTP with nodemailer — Mailpit, a relay, any SMTP server. */
export class SmtpTransport implements EmailTransport {
	readonly name = 'smtp'

	constructor(private readonly _transporter: SmtpTransporterLike) {}

	/**
	 * Imports `nodemailer` (an optional peer) at boot — a missing package
	 * fails the boot, not the first email. No connection is opened until the
	 * first message.
	 */
	static async create(options: SmtpTransportOptions): Promise<SmtpTransport> {
		const nodemailer = await import('nodemailer')
		const { url, ...given } = options
		const rest = {
			...SMTP_TIMEOUTS,
			...given,
		}
		const transporter = url
			? nodemailer.createTransport({
					...rest,
					url,
				})
			: nodemailer.createTransport(rest)

		return new SmtpTransport(transporter as unknown as SmtpTransporterLike)
	}

	async send(message: EmailMessage): Promise<EmailTransportResult> {
		const info = await this._transporter.sendMail(toSmtpMail(message))

		return info.messageId
			? {
					messageId: info.messageId,
				}
			: {}
	}

	close(): void {
		this._transporter.close()
	}
}
