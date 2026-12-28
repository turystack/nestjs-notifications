import type {
	EmailMessage,
	SesClientLike,
	SesTransportOptions,
} from '@/email/email.types.js'
import type {
	EmailTransport,
	EmailTransportResult,
} from '@/email/transports/transport.interface.js'

/**
 * The retry and timeouts of the SES client the transport builds — the SDK's
 * own retry, not a second one around it: the SDK knows which SES errors are
 * worth a retry (throttling, transient, 5xx) and keeps a retry quota, and a
 * retry stacked on top would multiply the attempts. A message that still
 * fails goes back to the notification queue, whose redelivery and dead-letter
 * queue cover a longer SES outage. The SDK's own timeouts are `0` — no limit.
 *
 * `SendEmail` takes no idempotency key: an attempt retried after a timeout
 * or a 5xx may already have been sent, so the e-mail can arrive twice.
 * `throwOnRequestTimeout` needs `@smithy/node-http-handler` ≥ 4.4.0, which
 * `@aws-sdk/client-sesv2` ≥ 3.910.0 requires.
 */
export const SES_CLIENT_DEFAULTS = {
	connectionTimeoutMilliseconds: 5_000,
	maxAttempts: 3,
	requestTimeoutMilliseconds: 10_000,
	retryMode: 'standard',
} as const satisfies Required<
	Pick<
		SesTransportOptions,
		| 'connectionTimeoutMilliseconds'
		| 'maxAttempts'
		| 'requestTimeoutMilliseconds'
		| 'retryMode'
	>
>

/** Builds a `SendEmailCommand` from its input. */
type CommandFactory = (input: SesSendEmailInput) => unknown

/** The `SendEmailCommand` input this transport sends. */
export type SesSendEmailInput = {
	ConfigurationSetName?: string
	Content: {
		Simple: {
			Body: {
				Html: {
					Charset: 'UTF-8'
					Data: string
				}
				Text: {
					Charset: 'UTF-8'
					Data: string
				}
			}
			/** Extra headers (`Message.Headers`, SESv2). */
			Headers?: {
				Name: string
				Value: string
			}[]
			Subject: {
				Charset: 'UTF-8'
				Data: string
			}
		}
	}
	Destination: {
		BccAddresses?: string[]
		CcAddresses?: string[]
		ToAddresses: string[]
	}
	FromEmailAddress: string
	ReplyToAddresses?: string[]
}

/** The SESv2 `SendEmail` input for one message — HTML and text, UTF-8. */
export function toSesInput(
	message: EmailMessage,
	configurationSetName?: string,
): SesSendEmailInput {
	return {
		...(configurationSetName && {
			ConfigurationSetName: configurationSetName,
		}),
		Content: {
			Simple: {
				Body: {
					Html: {
						Charset: 'UTF-8',
						Data: message.html,
					},
					Text: {
						Charset: 'UTF-8',
						Data: message.text,
					},
				},
				...(Object.keys(message.headers).length > 0 && {
					Headers: Object.entries(message.headers).map(([name, value]) => ({
						Name: name,
						Value: value,
					})),
				}),
				Subject: {
					Charset: 'UTF-8',
					Data: message.subject,
				},
			},
		},
		Destination: {
			...(message.bcc.length > 0 && {
				BccAddresses: [
					...message.bcc,
				],
			}),
			...(message.cc.length > 0 && {
				CcAddresses: [
					...message.cc,
				],
			}),
			ToAddresses: [
				...message.to,
			],
		},
		FromEmailAddress: message.from,
		...(message.replyTo.length > 0 && {
			ReplyToAddresses: [
				...message.replyTo,
			],
		}),
	}
}

/** Sends through Amazon SES v2 (`SendEmail`, simple content). */
export class SesTransport implements EmailTransport {
	readonly name = 'ses'

	constructor(
		private readonly _sesClient: SesClientLike,
		private readonly _commandFactory: CommandFactory,
		private readonly _configurationSetName?: string,
		/** Whether this transport built the client, and so destroys it. */
		private readonly _ownsClient = false,
	) {}

	/**
	 * Imports `@aws-sdk/client-sesv2` (an optional peer) and builds the client,
	 * at boot — a missing package fails the boot, not the first email. The
	 * client it builds retries and times out as {@link SES_CLIENT_DEFAULTS}
	 * says, unless the options say otherwise; a `client` passed in is used as
	 * it is.
	 */
	static async create(options: SesTransportOptions): Promise<SesTransport> {
		const { SESv2Client, SendEmailCommand } = await import(
			'@aws-sdk/client-sesv2'
		)
		const client =
			options.client ??
			new SESv2Client({
				credentials: options.credentials,
				maxAttempts: options.maxAttempts ?? SES_CLIENT_DEFAULTS.maxAttempts,
				region: options.region,
				// A plain object: the SDK builds its `NodeHttpHandler` from it.
				requestHandler: {
					connectionTimeout:
						options.connectionTimeoutMilliseconds ??
						SES_CLIENT_DEFAULTS.connectionTimeoutMilliseconds,
					requestTimeout:
						options.requestTimeoutMilliseconds ??
						SES_CLIENT_DEFAULTS.requestTimeoutMilliseconds,
					// Without it a request past its timeout only logs a warning.
					throwOnRequestTimeout: true,
				},
				retryMode: options.retryMode ?? SES_CLIENT_DEFAULTS.retryMode,
			})

		return new SesTransport(
			client,
			(input) => new SendEmailCommand(input),
			options.configurationSetName,
			!options.client,
		)
	}

	async send(message: EmailMessage): Promise<EmailTransportResult> {
		const output = await this._sesClient.send(
			this._commandFactory(toSesInput(message, this._configurationSetName)),
		)

		return output.MessageId
			? {
					messageId: output.MessageId,
				}
			: {}
	}

	/** Destroys the client it built; a client passed in is the app's. */
	close(): void {
		if (this._ownsClient) {
			this._sesClient.destroy?.()
		}
	}
}
