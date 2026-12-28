import {
	type HttpClient,
	type HttpClientOptions,
	HttpStatusError,
	HttpTimeoutError,
	HttpUnreachableError,
} from '@turystack/nestjs-http'

import type {
	WhatsAppTransport,
	WhatsAppTransportResult,
} from '@/whatsapp/transports/transport.interface.js'
import type { WhatsAppComponent } from '@/whatsapp/whatsapp.define.js'
import {
	type MetaWhatsAppOptions,
	WHATSAPP_GRAPH_API_VERSION,
	type WhatsAppDeliveryPolicy,
	type WhatsAppMessage,
} from '@/whatsapp/whatsapp.types.js'

/** Where the Cloud API lives. */
export const META_GRAPH_API_ORIGIN = 'https://graph.facebook.com'

const DEFAULT_TIMEOUT_MILLISECONDS = 10_000

/**
 * The name of the `@turystack/nestjs-http` client `NotificationsModule.forRoot`
 * registers for the Cloud API.
 */
export const WHATSAPP_HTTP_CLIENT = 'whatsapp_meta'

/** Attempts per message, the first included, unless the template says otherwise. */
const DEFAULT_ATTEMPTS = 3

/** First wait between attempts, doubled each time, with full jitter. */
const DEFAULT_RETRY_DELAY_MILLISECONDS = 500

/** The longest wait between attempts; a `Retry-After` past it is left to the queue. */
const MAX_RETRY_DELAY_MILLISECONDS = 5_000

/**
 * Every 4xx comes back as a response, never thrown: Meta's error code is in
 * the body (`131026`, `132001`, `130429`), and the client never hands a
 * failed body over.
 */
const META_ANSWERS: readonly number[] = Array.from(
	{
		length: 100,
	},
	(_, index) => 400 + index,
)

/**
 * Meta's codes for a request it refused before taking it — a rate or
 * throughput limit: `4` (app call rate), `80007` (account rate), `130429`
 * (Cloud API throughput), `131056` (too many messages to one recipient). The
 * message was not sent, so another attempt cannot duplicate it. Meta's error
 * codes page: https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
 */
export const META_NOT_TAKEN_CODES: ReadonlySet<string> = new Set([
	'4',
	'80007',
	'130429',
	'131056',
])

/**
 * Transport failures raised before the request left the process: nothing
 * reached Meta. A reset or a closed socket (`ECONNRESET`, `UND_ERR_SOCKET`)
 * is not here — the body may have gone.
 */
export const NOT_SENT_CAUSES: ReadonlySet<string> = new Set([
	'EAI_AGAIN',
	'ECONNREFUSED',
	'EHOSTUNREACH',
	'ENETUNREACH',
	'ENOTFOUND',
	'UND_ERR_CONNECT_TIMEOUT',
])

/**
 * The options of the {@link WHATSAPP_HTTP_CLIENT} client: 10 s per attempt,
 * the circuit on, and **no retry of its own** — the Cloud API takes no
 * idempotency key (nor any deduplication field: `biz_opaque_callback_data`
 * only comes back on a status webhook), so the transport decides what is
 * safe to send again ({@link WhatsAppDeliveryPolicy}).
 */
export const WHATSAPP_HTTP_CLIENT_OPTIONS: HttpClientOptions = {
	baseUrl: META_GRAPH_API_ORIGIN,
	retry: false,
	timeout: DEFAULT_TIMEOUT_MILLISECONDS,
}

/** A host that serves the Cloud API: where it is and how it is signed in to. */
export type CloudApiGateway = {
	/** The option and variable of the credential, as the boot error names it. */
	credential: string
	headers: (credential: string) => Record<string, string>
	/** The transport's name, in logs and in `notifications.transport_failed`. */
	name: string
	origin: string
	/** What comes before the version in the path. */
	prefix: string
	/** The Graph API version called unless `graphApiVersion` says otherwise. */
	version: string
}

const META_GATEWAY: CloudApiGateway = {
	credential: 'accessToken (WHATSAPP_ACCESS_TOKEN)',
	headers: (accessToken) => ({
		Authorization: `Bearer ${accessToken}`,
	}),
	name: 'meta',
	origin: META_GRAPH_API_ORIGIN,
	prefix: '',
	version: WHATSAPP_GRAPH_API_VERSION,
}

/** Why an attempt failed, as the retry policy reads it. */
type AttemptFailure = {
	/** Thrown when the attempts end. */
	error: unknown
	/** `'not_sent'`: Meta never took it; `'ambiguous'`: it may have. `undefined`: final. */
	kind?: 'ambiguous' | 'not_sent'
	/** The wait Meta asked for (`Retry-After`), in milliseconds. */
	retryAfterMilliseconds?: number
}

/** The `Retry-After` of a response, in milliseconds (seconds or an HTTP date). */
function retryAfterOf(headers: Headers): number | undefined {
	const value = headers.get('retry-after')

	if (value === null) {
		return undefined
	}

	const seconds = Number(value)

	if (Number.isFinite(seconds)) {
		return Math.max(0, seconds * 1000)
	}

	const date = Date.parse(value)

	return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now())
}

const sleep = (milliseconds: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, milliseconds)
	})

/** The body of `POST /<version>/<phone number id>/messages` for a template. */
export type MetaTemplateMessageBody = {
	messaging_product: 'whatsapp'
	recipient_type: 'individual'
	template: {
		components: readonly WhatsAppComponent[]
		language: {
			code: string
		}
		name: string
	}
	to: string
	type: 'template'
}

/** Meta's template message for one rendered message — never its metadata. */
export function toMetaTemplateMessage(
	message: WhatsAppMessage,
): MetaTemplateMessageBody {
	return {
		messaging_product: 'whatsapp',
		recipient_type: 'individual',
		template: {
			components: message.components,
			language: {
				code: message.language,
			},
			name: message.name,
		},
		to: message.to,
		type: 'template',
	}
}

/**
 * A refusal of the Cloud API. `code` is Meta's error code (`131026`,
 * `132001`) — or `http_<status>` when the body names none — and is all
 * that survives into `notifications.transport_failed`: Meta's message is free
 * text that can quote a template parameter, and a parameter can be a secret
 * (the sign-in code).
 */
export class MetaCloudApiError extends Error {
	readonly code: string
	readonly status: number

	constructor(status: number, code: string) {
		super(`WhatsApp Cloud API refused the message (${code})`)
		this.name = 'MetaCloudApiError'
		this.status = status
		this.code = code
	}
}

/** Meta's error code in a Graph API error body: `{ error: { code } }`. */
function graphErrorCode(body: unknown, status: number): string {
	const code = (
		body as
			| {
					error?: {
						code?: unknown
					}
			  }
			| undefined
	)?.error?.code
	// Digits only: a string code is Meta's text, and it becomes a log field.
	const named = /^\d{1,10}$/.test(String(code ?? ''))

	return named ? String(code) : `http_${status}`
}

async function jsonOf(response: Response): Promise<unknown> {
	try {
		return await response.json()
	} catch {
		return undefined
	}
}

/** The id Meta answers for a sent message, `messages[0].id`. */
function messageIdOf(body: unknown): WhatsAppTransportResult {
	const messageId = (
		body as
			| {
					messages?: {
						id?: unknown
					}[]
			  }
			| undefined
	)?.messages?.[0]?.id

	return typeof messageId === 'string' && messageId !== ''
		? {
				messageId,
			}
		: {}
}

/**
 * Sends template messages through Meta's WhatsApp Cloud API —
 * `WHATSAPP_DELIVERY=meta`. One `POST
 * https://graph.facebook.com/<version>/<WHATSAPP_PHONE_NUMBER_ID>/messages`
 * per message, `Authorization: Bearer <WHATSAPP_ACCESS_TOKEN>`; the id Meta
 * answers (`messages[0].id`, a `wamid.…`) is the message id `send` returns.
 *
 * With `http` — the {@link WHATSAPP_HTTP_CLIENT} client `NotificationsModule`
 * registers — the call has the ecosystem's timeout, circuit breaker, log
 * line and metric, and the transport retries only what the template's
 * {@link WhatsAppDeliveryPolicy} allows (`'safe'` by default: only what Meta
 * never took). A refusal fails with {@link MetaCloudApiError}: Meta's code
 * for a 4xx, `http_<status>` for a 5xx. A timeout, an open circuit or an
 * unreachable host fails with the client's own error (`http.timeout`,
 * `http.circuit_open`, `http.unreachable`). Without `http` it calls `fetch`
 * once, with only a timeout, as it always did.
 */
export class MetaWhatsAppTransport implements WhatsAppTransport {
	readonly name: string
	private readonly _fetch: typeof fetch
	private readonly _headers: Record<string, string>
	private readonly _path: string
	private readonly _url: string

	constructor(
		private readonly _options: MetaWhatsAppOptions,
		gateway: CloudApiGateway = META_GATEWAY,
	) {
		const accessToken = _options.accessToken?.trim()
		const phoneNumberId = _options.phoneNumberId?.trim()

		if (!accessToken || !phoneNumberId) {
			throw new Error(
				`[NotificationsModule] whatsapp.delivery is ${gateway.name}: phoneNumberId (WHATSAPP_PHONE_NUMBER_ID) and ${gateway.credential} are required`,
			)
		}

		const version = _options.graphApiVersion ?? gateway.version
		const validVersion = /^v\d+\.\d+$/.test(version)

		if (!validVersion) {
			throw new Error(
				`[NotificationsModule] whatsapp.graphApiVersion must read like v27.0 — got ${version}`,
			)
		}

		this._fetch = _options.fetch ?? globalThis.fetch
		this.name = gateway.name
		this._headers = gateway.headers(accessToken)
		this._path = `${gateway.prefix}/${version}/${encodeURIComponent(phoneNumberId)}/messages`
		this._url = `${gateway.origin}${this._path}`
	}

	/** The endpoint this transport posts to. */
	get url(): string {
		return this._url
	}

	async send(
		message: WhatsAppMessage,
		policy?: WhatsAppDeliveryPolicy,
	): Promise<WhatsAppTransportResult> {
		const { http } = this._options

		return http
			? this._sendThrough(http, message, policy)
			: this._sendByFetch(message, policy)
	}

	/**
	 * Sends through the client, retrying as `policy.retry` says:
	 *
	 * - `'safe'` (default) — only what Meta never took: a connection that
	 *   never opened ({@link NOT_SENT_CAUSES}), a `408`, a `429`, or a 4xx with
	 *   a rate-limit code ({@link META_NOT_TAKEN_CODES}). A timeout or a 5xx may
	 *   come after Meta accepted the message: the transport fails at once and
	 *   the queue's redelivery decides;
	 * - `'unsafe'` — also a timeout and a 5xx: a duplicate is possible.
	 */
	private async _sendThrough(
		http: HttpClient,
		message: WhatsAppMessage,
		policy: WhatsAppDeliveryPolicy = {},
	): Promise<WhatsAppTransportResult> {
		const attempts = Math.max(1, policy.attempts ?? DEFAULT_ATTEMPTS)
		const retriesAmbiguous = policy.retry === 'unsafe'
		const timeout =
			policy.timeoutMilliseconds ?? this._options.timeoutMilliseconds
		const baseDelay =
			this._options.retryDelayMilliseconds ?? DEFAULT_RETRY_DELAY_MILLISECONDS
		const body = toMetaTemplateMessage(message)

		for (let attempt = 1; ; attempt += 1) {
			const outcome = await this._attempt(http, body, timeout)

			if ('result' in outcome) {
				return outcome.result
			}

			const { error, kind, retryAfterMilliseconds } = outcome.failure
			const retryable =
				kind === 'not_sent' || (kind === 'ambiguous' && retriesAmbiguous)
			const waitsTooLong =
				retryAfterMilliseconds !== undefined &&
				retryAfterMilliseconds > MAX_RETRY_DELAY_MILLISECONDS

			if (!retryable || attempt >= attempts || waitsTooLong) {
				throw error
			}

			const backoff =
				Math.random() *
				Math.min(MAX_RETRY_DELAY_MILLISECONDS, baseDelay * 2 ** (attempt - 1))

			await sleep(Math.max(backoff, retryAfterMilliseconds ?? 0))
		}
	}

	/** One `POST`, read into a result or a classified failure. */
	private async _attempt(
		http: HttpClient,
		body: MetaTemplateMessageBody,
		timeout: number | undefined,
	): Promise<
		| {
				result: WhatsAppTransportResult
		  }
		| {
				failure: AttemptFailure
		  }
	> {
		let response: Awaited<ReturnType<HttpClient['post']>>

		try {
			response = await http.post(this._path, {
				accept: META_ANSWERS,
				body,
				headers: this._headers,
				// The phone number id stays out of the log line: one shape per call.
				route: '/:version/:phone_number_id/messages',
				...(timeout !== undefined && {
					timeout,
				}),
			})
		} catch (error) {
			if (error instanceof HttpStatusError) {
				return {
					failure: {
						error: new MetaCloudApiError(error.status, `http_${error.status}`),
						kind: 'ambiguous',
					},
				}
			}

			if (error instanceof HttpTimeoutError) {
				return {
					failure: {
						error,
						kind: 'ambiguous',
					},
				}
			}

			const neverSent =
				error instanceof HttpUnreachableError &&
				typeof error.cause === 'string' &&
				NOT_SENT_CAUSES.has(error.cause)

			return {
				failure: {
					error,
					kind: neverSent
						? 'not_sent'
						: error instanceof HttpUnreachableError
							? 'ambiguous'
							: undefined,
				},
			}
		}

		if (response.status < 400) {
			return {
				result: messageIdOf(response.data),
			}
		}

		const code = graphErrorCode(response.data, response.status)
		const notTaken =
			response.status === 408 ||
			response.status === 429 ||
			META_NOT_TAKEN_CODES.has(code)
		const retryAfterMilliseconds = retryAfterOf(response.headers)

		return {
			failure: {
				error: new MetaCloudApiError(response.status, code),
				...(notTaken && {
					kind: 'not_sent' as const,
				}),
				...(retryAfterMilliseconds !== undefined && {
					retryAfterMilliseconds,
				}),
			},
		}
	}

	private async _sendByFetch(
		message: WhatsAppMessage,
		policy?: WhatsAppDeliveryPolicy,
	): Promise<WhatsAppTransportResult> {
		const response = await this._fetch(this._url, {
			body: JSON.stringify(toMetaTemplateMessage(message)),
			headers: {
				...this._headers,
				'Content-Type': 'application/json',
			},
			method: 'POST',
			signal: AbortSignal.timeout(
				policy?.timeoutMilliseconds ??
					this._options.timeoutMilliseconds ??
					DEFAULT_TIMEOUT_MILLISECONDS,
			),
		})
		const body = await jsonOf(response)

		if (!response.ok) {
			throw new MetaCloudApiError(
				response.status,
				graphErrorCode(body, response.status),
			)
		}

		return messageIdOf(body)
	}
}
