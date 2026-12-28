import type { KeyObject } from 'node:crypto'

import { PushProviderError } from '@/push/push.errors.js'
import { privateKeyOf, signJwt } from '@/push/push.jwt.js'
import type {
	NotificationPushMessage,
	NotificationPushResult,
	NotificationPushSender,
} from '@/push/push.types.js'

/** Google's OAuth 2.0 token endpoint: the `aud` of the assertion and where it goes. */
export const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token'

/** The scope FCM's HTTP v1 send takes. */
export const FCM_MESSAGING_SCOPE =
	'https://www.googleapis.com/auth/firebase.messaging'

/** An access token is renewed this long before Google says it expires. */
const ACCESS_TOKEN_MARGIN_MILLISECONDS = 60_000

/** The fields of a service account key the sender reads. */
export type FcmServiceAccount = {
	client_email: string
	private_key: string
	project_id: string
}

export type FcmPushSenderOptions = {
	/**
	 * The service account key (`FCM_SERVICE_ACCOUNT`): the JSON Google's
	 * console downloads, as text or parsed.
	 */
	serviceAccount: string | FcmServiceAccount
	/** One call's budget (the token's and the send's). Default 10 s. */
	timeoutMilliseconds?: number
	/** Replaces the global `fetch` — a test's. */
	fetch?: typeof fetch
	/** The clock the assertion and the token's expiry read. Default `Date.now`. */
	now?: () => number
}

type GoogleError = {
	error?: {
		details?: {
			'@type'?: string
			errorCode?: string
			fieldViolations?: {
				field?: string
			}[]
		}[]
		message?: string
		status?: string
	}
}

/** The service account the option holds, checked — never echoed. */
export function parseFcmServiceAccount(
	value: string | FcmServiceAccount,
): FcmServiceAccount {
	let parsed: unknown = value

	if (typeof value === 'string') {
		try {
			parsed = JSON.parse(value)
		} catch {
			throw new Error('[push] FCM_SERVICE_ACCOUNT is no JSON')
		}
	}

	const account = parsed as Partial<FcmServiceAccount> | null

	for (const field of [
		'client_email',
		'private_key',
		'project_id',
	] as const) {
		const present =
			typeof account?.[field] === 'string' && account[field].trim() !== ''

		if (!present) {
			throw new Error(`[push] FCM_SERVICE_ACCOUNT has no ${field}`)
		}
	}

	return account as FcmServiceAccount
}

/**
 * Sends a push through Firebase Cloud Messaging's HTTP v1 API:
 * `POST https://fcm.googleapis.com/v1/projects/<project_id>/messages:send`
 * with `{ message: { token, notification: { title, body }, data } }` —
 * `data` holds `topic`, `notification_id` and `open`, strings only.
 *
 * The bearer token is the service account's: a JWT signed RS256 with its
 * key (`iss` its e-mail, `scope` firebase.messaging, `aud` Google's token
 * endpoint, an hour long) exchanged at `oauth2.googleapis.com/token`
 * (`grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`), kept until a
 * minute before it expires.
 *
 * - 2xx — `sent`, with the message's `name`.
 * - `UNREGISTERED`, or `INVALID_ARGUMENT` about the token itself —
 *   `invalid_token`.
 * - Anything else throws `PushProviderError` named by Google's code (a 401
 *   also drops the token held), and the delivery is retried.
 */
export class FcmPushSender implements NotificationPushSender {
	readonly name = 'fcm'
	private readonly _account: FcmServiceAccount
	private readonly _key: KeyObject
	private readonly _fetch: typeof fetch
	private readonly _now: () => number
	private readonly _timeoutMilliseconds: number
	private _accessToken:
		| {
				expiresAt: number
				value: string
		  }
		| undefined

	constructor(options: FcmPushSenderOptions) {
		this._account = parseFcmServiceAccount(options.serviceAccount)
		this._key = privateKeyOf(
			this._account.private_key,
			'FCM_SERVICE_ACCOUNT private_key',
		)
		this._fetch = options.fetch ?? globalThis.fetch
		this._now = options.now ?? Date.now
		this._timeoutMilliseconds = options.timeoutMilliseconds ?? 10_000
	}

	async send(
		message: NotificationPushMessage,
	): Promise<NotificationPushResult> {
		const accessToken = await this._token()
		const response = await this._call(
			`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this._account.project_id)}/messages:send`,
			{
				body: JSON.stringify({
					message: {
						data: {
							topic: message.topic,
							...(message.notification_id !== null && {
								notification_id: message.notification_id,
							}),
							...(message.open !== null && {
								open: message.open,
							}),
						},
						notification: {
							body: message.body,
							title: message.title,
						},
						token: message.device.token,
					},
				}),
				headers: {
					authorization: `Bearer ${accessToken}`,
					'content-type': 'application/json',
				},
				method: 'POST',
			},
		)

		if (response.ok) {
			const sent = (await response.json().catch(() => ({}))) as {
				name?: unknown
			}

			return {
				outcome: 'sent',
				provider_message_id: typeof sent.name === 'string' ? sent.name : null,
			}
		}

		const failure = (await response.json().catch(() => ({}))) as GoogleError
		const details = failure.error?.details ?? []
		const errorCode = details.find((detail) =>
			detail['@type']?.endsWith('google.firebase.fcm.v1.FcmError'),
		)?.errorCode
		const status = failure.error?.status
		const code = errorCode ?? status ?? `http_${response.status}`

		if (code === 'UNREGISTERED') {
			return {
				outcome: 'invalid_token',
				reason: code,
			}
		}

		if (code === 'INVALID_ARGUMENT' && isAboutTheToken(failure)) {
			return {
				outcome: 'invalid_token',
				reason: code,
			}
		}

		if (response.status === 401) {
			this._accessToken = undefined
		}

		throw new PushProviderError('fcm', code, response.status)
	}

	/** The access token held, or a new one from the service account. */
	private async _token(): Promise<string> {
		const now = this._now()

		if (this._accessToken && now < this._accessToken.expiresAt) {
			return this._accessToken.value
		}

		const issuedAt = Math.floor(now / 1000)
		const assertion = signJwt(
			'RS256',
			{
				typ: 'JWT',
			},
			{
				aud: GOOGLE_OAUTH_TOKEN_URL,
				exp: issuedAt + 3600,
				iat: issuedAt,
				iss: this._account.client_email,
				scope: FCM_MESSAGING_SCOPE,
			},
			this._key,
		)
		const response = await this._call(GOOGLE_OAUTH_TOKEN_URL, {
			body: new URLSearchParams({
				assertion,
				grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
			}).toString(),
			headers: {
				'content-type': 'application/x-www-form-urlencoded',
			},
			method: 'POST',
		})
		const granted = (await response.json().catch(() => ({}))) as {
			access_token?: unknown
			expires_in?: unknown
		}

		if (!response.ok || typeof granted.access_token !== 'string') {
			throw new PushProviderError(
				'fcm',
				`oauth_${response.status}`,
				response.status,
			)
		}

		const lifetime =
			typeof granted.expires_in === 'number' ? granted.expires_in * 1000 : 0

		this._accessToken = {
			expiresAt: now + lifetime - ACCESS_TOKEN_MARGIN_MILLISECONDS,
			value: granted.access_token,
		}

		return granted.access_token
	}

	/** One request within the budget; a network failure is a `PushProviderError`. */
	private async _call(url: string, init: RequestInit): Promise<Response> {
		try {
			return await this._fetch(url, {
				...init,
				signal: AbortSignal.timeout(this._timeoutMilliseconds),
			})
		} catch (error) {
			const timedOut =
				error instanceof Error &&
				(error.name === 'TimeoutError' || error.name === 'AbortError')

			throw new PushProviderError(
				'fcm',
				timedOut ? 'timeout' : 'unreachable',
				null,
			)
		}
	}
}

/**
 * `INVALID_ARGUMENT` covers any bad field; it means the token only when a
 * violation names `message.token` or Google says the registration token
 * is not valid — a payload too large is the app's bug, not the device's.
 */
function isAboutTheToken(failure: GoogleError): boolean {
	const details = failure.error?.details ?? []
	const namesToken = details.some((detail) =>
		(detail.fieldViolations ?? []).some(
			(violation) => violation.field === 'message.token',
		),
	)

	return namesToken || /registration token/i.test(failure.error?.message ?? '')
}
