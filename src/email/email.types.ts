import type { EmailLayoutOptions } from '@/email/email.layout.js'
import type { EmailTransport } from '@/email/transports/transport.interface.js'

/** One address or several: `'ana@acme.com'` or `'Ana <ana@acme.com>'`. */
export type EmailAddresses = string | readonly string[]

/**
 * How the worker addresses one e-mail (and how a test renders one inline,
 * through `/testing`).
 */
export type EmailSendOptions = {
	/** The delivery's key (`email:<topic>:<recipient>:<identifier>`): never blank. */
	identifier: string
	/** Required: the lib never resolves a user's locale. */
	locale: string
	to: EmailAddresses
	bcc?: EmailAddresses
	cc?: EmailAddresses
	/** Overrides the channel's `from` for this message. */
	from?: string
	/**
	 * Extra headers of this message, by name: `{ 'X-Entity-Ref-ID': id }`.
	 * Printable ASCII only, no colon in a name, name and value together at
	 * most 996 characters (SES's limit); anything else throws before sending.
	 */
	headers?: Readonly<Record<string, string>>
	/** Overrides the channel's `replyTo` for this message. */
	replyTo?: EmailAddresses
}

/** SES (`@aws-sdk/client-sesv2`) — the default transport. */
export type SesTransportOptions = {
	/**
	 * A ready client; when set, `region`, `credentials`, the retry and the
	 * timeouts are ignored — the client brings its own.
	 */
	client?: SesClientLike
	/** SES configuration set — event destinations, IP pool, suppression. */
	configurationSetName?: string
	/**
	 * Most milliseconds to open the connection. Default `5_000` — the SDK's
	 * own default, `0`, waits forever.
	 */
	connectionTimeoutMilliseconds?: number
	credentials?: {
		accessKeyId: string
		secretAccessKey: string
		sessionToken?: string
	}
	/**
	 * Attempts per message, the first included — the SDK's own retry: only
	 * throttling, transient and 5xx errors, with backoff and its retry quota.
	 * Default `3`.
	 */
	maxAttempts?: number
	/** Defaults to the SDK's resolution (`AWS_REGION`, the profile). */
	region?: string
	/**
	 * Most milliseconds one attempt may take, request and response; past it
	 * the attempt fails (`TimeoutError`) and the SDK retries it. Default
	 * `10_000` — the SDK's own default, `0`, waits forever.
	 */
	requestTimeoutMilliseconds?: number
	/**
	 * The SDK's retry mode: `'standard'` (default) or `'adaptive'`, which also
	 * slows the client down while SES throttles it.
	 */
	retryMode?: 'adaptive' | 'standard'
}

/** The part of `SESv2Client` the transport calls. */
export type SesClientLike = {
	destroy?(): void
	send(command: unknown): Promise<{
		MessageId?: string
	}>
}

/** SMTP (`nodemailer`) — Mailpit in integration tests, or any relay. */
export type SmtpTransportOptions = {
	auth?: {
		pass: string
		user: string
	}
	host?: string
	/** Keeps connections open between messages. */
	pool?: boolean
	port?: number
	/** TLS from the first byte (port 465). Leave unset for STARTTLS. */
	secure?: boolean
	tls?: {
		rejectUnauthorized?: boolean
	}
	/**
	 * `smtp://user:pass@host:port`. What it sets wins over the other fields
	 * (nodemailer ≥ 10 applies the parsed URL last); they fill what it omits.
	 */
	url?: string
}

/** Exactly one transport. */
export type EmailTransportOptions =
	| {
			ses: SesTransportOptions
	  }
	| {
			smtp: SmtpTransportOptions
	  }
	| {
			/** Any {@link EmailTransport} — the testing helper's in-memory one. */
			custom: EmailTransport
	  }

/** The `email` options of `NotificationsModule.forRoot`. */
export type EmailChannelOptions = {
	/**
	 * Sender of every message: `'Acme <no-reply@acme.com>'` — on a stage,
	 * `config.get('EMAIL_FROM')`. Unset or blank, nothing is delivered: every
	 * message is rendered into the in-memory transport, read through
	 * `EmailOutbox` — a test, a script. Read only where messages are
	 * delivered (the e-mail worker): an app that only `send`s needs none.
	 */
	from?: string
	/**
	 * The brand and the stage every message wears: each template's body is
	 * rendered inside `EmailLayout` — logo, card, signature — with a banner
	 * marking it a test on every stage but `prd`. Pass the app's brand
	 * package's values, never literals; checked at boot (hex colours, an
	 * absolute logo URL). The layout's words are the app's
	 * (`email.layout.*`, see `EMAIL_LAYOUT_KEYS`). Unset, templates render
	 * bare.
	 */
	layout?: EmailLayoutOptions
	replyTo?: EmailAddresses
	/**
	 * Where a message goes when `from` is set; SES (`{ ses: {} }`) when
	 * unset. Without `from` it is checked but not built.
	 */
	transport?: EmailTransportOptions
}

/**
 * What a contributor of headers sees of an e-mail being sent — before it
 * is queued or rendered, in the caller's context.
 */
export type EmailHeadersInput = {
	bcc: readonly string[]
	cc: readonly string[]
	/** The locale the caller passed, not yet resolved. */
	locale: string
	/** The properties as the caller passed them. */
	properties: Readonly<Record<string, unknown>>
	/** Template id. */
	template: string
	to: readonly string[]
}

/**
 * Headers added to every e-mail the lib builds — what an app
 * provides under `EMAIL_HEADERS`. Called synchronously inside
 * `notificationService.send` — so it reads the caller's request context (a
 * test run's id) — and again in the worker for each e-mail. Its headers are
 * checked like a call's `headers`; what `send` gathered wins on a shared
 * name. It may return `{}`. A contributor that throws fails the call.
 */
export type EmailHeadersContributor = (
	email: EmailHeadersInput,
) => Readonly<Record<string, string>>

/** An e-mail ready for a transport: rendered, addressed, translated. */
export type EmailMessage = {
	bcc: readonly string[]
	cc: readonly string[]
	from: string
	/** The extra headers the message was given, by name; empty without any. */
	headers: Readonly<Record<string, string>>
	html: string
	/** The resolved locale it was rendered in. */
	locale: string
	replyTo: readonly string[]
	subject: string
	/** Template id — for logs and the in-memory transport. */
	template: string
	text: string
	to: readonly string[]
}

/** What `render` returns for an e-mail template. */
export type RenderedEmail = {
	html: string
	/** The resolved locale. */
	locale: string
	subject: string
	text: string
}
