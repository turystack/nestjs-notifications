import type { KeyObject } from 'node:crypto'
import {
	type ClientHttp2Session,
	connect,
	constants,
	type IncomingHttpHeaders,
} from 'node:http2'

import { PushProviderError } from '@/push/push.errors.js'
import { privateKeyOf, signJwt } from '@/push/push.jwt.js'
import type {
	NotificationPushMessage,
	NotificationPushResult,
	NotificationPushSender,
} from '@/push/push.types.js'

/** Which APNs serves the app: the App Store's, or development builds'. */
export type ApnsEnvironment = 'production' | 'sandbox'

/** APNs' hosts, by environment (port 443, HTTP/2 over TLS). */
export const APNS_ORIGINS: Readonly<Record<ApnsEnvironment, string>> = {
	production: 'https://api.push.apple.com',
	sandbox: 'https://api.sandbox.push.apple.com',
}

/**
 * How long a provider token is reused. Apple refuses one older than an
 * hour and asks for a new one no more than every 20 minutes.
 */
export const APNS_TOKEN_LIFETIME_MILLISECONDS = 50 * 60_000

/** The reasons that say the token will never work again (Apple's table). */
const INVALID_TOKEN_REASONS = new Set([
	'BadDeviceToken',
	'Unregistered',
])

export type ApnsPushSenderOptions = {
	/**
	 * The bundle id of each app, by the audience its devices register from
	 * (`{ member: 'com.acme.member' }`): the push's `apns-topic`.
	 */
	bundleIds: Readonly<Record<string, string>>
	/** `APNS_ENVIRONMENT`: `production` (default) or `sandbox`. */
	environment?: ApnsEnvironment
	/** The 10-character id of the signing key (`APNS_KEY_ID`). */
	keyId: string
	/** The `.p8` key's PEM (`APNS_PRIVATE_KEY`); `\n` escapes are accepted. */
	privateKey: string
	/** The 10-character Team ID (`APNS_TEAM_ID`). */
	teamId: string
	/** One push's budget. Default 10 s. */
	timeoutMilliseconds?: number
	/** Replaces the environment's host — a test's local HTTP/2 server. */
	origin?: string
	/** The clock the token is stamped with. Default `Date.now`. */
	now?: () => number
}

type ApnsResponse = {
	body: string
	headers: IncomingHttpHeaders
	status: number
}

/**
 * Sends a push through Apple's APNs: HTTP/2 (`node:http2`), one connection
 * reused across pushes, token-based authentication — a JWT signed ES256
 * with the `.p8` key (`kid` the key id, `iss` the team id), renewed every
 * 50 minutes. `POST /3/device/<token>` with `apns-topic` the bundle id of
 * the device's app,
 * `apns-push-type: alert`, `apns-priority: 10`, and the payload
 * `{ aps: { alert: { title, body }, sound }, notification_id, open, topic }`.
 *
 * - `200` — `sent`, with the `apns-id` Apple answers.
 * - `410`, `BadDeviceToken`, `Unregistered` — `invalid_token`: the worker
 *   marks the device and moves on.
 * - A device of an app without a bundle id throws `PushProviderError`
 *   (`not_configured`), before any request.
 * - Anything else throws `PushProviderError` named by Apple's reason
 *   (`ExpiredProviderToken` also drops the token held), and the delivery
 *   is retried.
 */
export class ApnsPushSender implements NotificationPushSender {
	readonly name = 'apns'
	private readonly _key: KeyObject
	private readonly _origin: string
	private readonly _now: () => number
	private readonly _timeoutMilliseconds: number
	private _session: ClientHttp2Session | undefined
	private _token:
		| {
				issuedAt: number
				value: string
		  }
		| undefined

	constructor(private readonly _options: ApnsPushSenderOptions) {
		for (const field of [
			'keyId',
			'privateKey',
			'teamId',
		] as const) {
			if (!_options[field]?.trim()) {
				throw new Error(`[push] APNs needs ${field}`)
			}
		}

		const bundleIds = Object.values(_options.bundleIds)

		if (
			bundleIds.length === 0 ||
			bundleIds.some((bundleId) => !bundleId.trim())
		) {
			throw new Error('[push] APNs needs bundleIds, one per app')
		}

		const environment = _options.environment ?? 'production'

		if (!Object.hasOwn(APNS_ORIGINS, environment)) {
			throw new Error(
				`[push] APNs environment "${environment}" is neither production nor sandbox`,
			)
		}

		this._key = privateKeyOf(_options.privateKey, 'APNS_PRIVATE_KEY')
		this._origin = _options.origin ?? APNS_ORIGINS[environment]
		this._now = _options.now ?? Date.now
		this._timeoutMilliseconds = _options.timeoutMilliseconds ?? 10_000
	}

	async send(
		message: NotificationPushMessage,
	): Promise<NotificationPushResult> {
		const { audience } = message.device
		const bundleId = Object.hasOwn(this._options.bundleIds, audience)
			? this._options.bundleIds[audience]
			: undefined

		if (!bundleId) {
			throw new PushProviderError('apns', 'not_configured', null)
		}

		const response = await this._request(message, bundleId)

		if (response.status === 200) {
			const apnsId = response.headers['apns-id']

			return {
				outcome: 'sent',
				provider_message_id: typeof apnsId === 'string' ? apnsId : null,
			}
		}

		const reason = reasonOf(response.body) ?? `http_${response.status}`

		if (response.status === 410 || INVALID_TOKEN_REASONS.has(reason)) {
			return {
				outcome: 'invalid_token',
				reason,
			}
		}

		if (
			reason === 'ExpiredProviderToken' ||
			reason === 'InvalidProviderToken'
		) {
			this._token = undefined
		}

		throw new PushProviderError('apns', reason, response.status)
	}

	/** Closes the connection; the next push opens another. */
	close(): void {
		this._session?.close()
		this._session = undefined
	}

	/** The provider token, signed again once it is 50 minutes old. */
	private _providerToken(): string {
		const now = this._now()
		const fresh =
			this._token !== undefined &&
			now - this._token.issuedAt < APNS_TOKEN_LIFETIME_MILLISECONDS

		if (!fresh) {
			this._token = {
				issuedAt: now,
				value: signJwt(
					'ES256',
					{
						kid: this._options.keyId,
					},
					{
						iat: Math.floor(now / 1000),
						iss: this._options.teamId,
					},
					this._key,
				),
			}
		}

		return (
			this._token as {
				value: string
			}
		).value
	}

	/** The open connection, or a new one; dropped when it closes or fails. */
	private _connection(): ClientHttp2Session {
		const usable =
			this._session !== undefined &&
			!this._session.closed &&
			!this._session.destroyed

		if (usable) {
			return this._session as ClientHttp2Session
		}

		const session = connect(this._origin)
		const forget = () => {
			if (this._session === session) {
				this._session = undefined
			}
		}

		session.on('close', forget)
		session.on('goaway', forget)
		// Without a listener an 'error' would crash the process; the request
		// on it fails on its own.
		session.on('error', forget)
		session.unref()
		this._session = session

		return session
	}

	private _request(
		message: NotificationPushMessage,
		bundleId: string,
	): Promise<ApnsResponse> {
		const body = JSON.stringify({
			aps: {
				alert: {
					body: message.body,
					title: message.title,
				},
				sound: 'default',
			},
			notification_id: message.notification_id,
			open: message.open,
			topic: message.topic,
		})

		return new Promise((resolve, reject) => {
			let session: ClientHttp2Session

			try {
				session = this._connection()
			} catch {
				reject(new PushProviderError('apns', 'unreachable', null))

				return
			}

			const stream = session.request({
				[constants.HTTP2_HEADER_METHOD]: 'POST',
				[constants.HTTP2_HEADER_PATH]: `/3/device/${encodeURIComponent(message.device.token)}`,
				'apns-priority': '10',
				'apns-push-type': 'alert',
				'apns-topic': bundleId,
				authorization: `bearer ${this._providerToken()}`,
				'content-type': 'application/json',
			})
			const chunks: Buffer[] = []
			let headers: IncomingHttpHeaders = {}
			let settled = false
			const timer = setTimeout(() => {
				fail('timeout')
				stream.close(constants.NGHTTP2_CANCEL)
			}, this._timeoutMilliseconds)
			const fail = (code: string) => {
				if (!settled) {
					settled = true
					clearTimeout(timer)
					reject(new PushProviderError('apns', code, null))
				}
			}

			stream.on('response', (received) => {
				headers = received
			})
			stream.on('data', (chunk: Buffer) => {
				chunks.push(chunk)
			})
			stream.on('end', () => {
				if (settled) {
					return
				}

				settled = true
				clearTimeout(timer)
				resolve({
					body: Buffer.concat(chunks).toString('utf8'),
					headers,
					status: Number(headers[constants.HTTP2_HEADER_STATUS] ?? 0),
				})
			})
			stream.on('error', () => fail('unreachable'))
			stream.end(body)
		})
	}
}

/** Apple's `reason`, when the body holds one. */
function reasonOf(body: string): string | undefined {
	try {
		const parsed = JSON.parse(body) as {
			reason?: unknown
		}

		return typeof parsed.reason === 'string' && parsed.reason !== ''
			? parsed.reason
			: undefined
	} catch {
		return undefined
	}
}
