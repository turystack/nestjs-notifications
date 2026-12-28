import {
	type NotificationRealtimePublisher,
	type RealtimeEvent,
	realtimeNamespaceOf,
} from '@/realtime/realtime.publisher.js'

/** AWS credentials as the signer reads them. */
export type AppSyncCredentials = {
	accessKeyId: string
	secretAccessKey: string
	sessionToken?: string
}

/** Static credentials, or what returns them (a provider chain caches its own). */
export type AppSyncCredentialsProvider =
	| AppSyncCredentials
	| (() => Promise<AppSyncCredentials>)

export type AppSyncRealtimePublisherOptions = {
	/**
	 * `REALTIME_EVENTS_ENDPOINT`: the Event API's HTTP endpoint, ending in
	 * `/event` — `https://<id>.appsync-api.<region>.amazonaws.com/event` on
	 * AWS, any `http://` or `https://` host otherwise (an emulator, a custom
	 * domain), as an AWS SDK `endpoint` override.
	 */
	endpoint: string
	/**
	 * `REALTIME_EVENTS_NAMESPACES`: the namespaces the Event API declares
	 * (`user`, `chat`). Set, a channel of any other is refused before the
	 * call; unset, AppSync is left to refuse it.
	 */
	namespaces?: readonly string[]
	/**
	 * `REALTIME_EVENTS_REGION`: the region the request is signed for.
	 * Default: read from the endpoint's host when it is AWS's; any other
	 * host needs it.
	 */
	region?: string
	/** Default: the AWS SDK's default provider chain (`@aws-sdk/credential-provider-node`). */
	credentials?: AppSyncCredentialsProvider
	/** Replaces the global `fetch` — a test's. */
	fetch?: typeof fetch
}

/** A Lambda waits for the publish before it answers: past this it is dropped. */
const PUBLISH_TIMEOUT_MILLISECONDS = 3_000

/** A namespace AppSync accepts: letters, digits and dashes, up to 50. */
const NAMESPACE_PATTERN = /^[A-Za-z0-9-]{1,50}$/

/** `<id>.appsync-api.<region>.amazonaws.com(.cn)`: the region of an Event API's own host. */
const APPSYNC_HOST = /\.appsync-api\.([a-z0-9-]+)\.amazonaws\.com(?:\.cn)?$/

/**
 * A publish AppSync did not take: an HTTP status that is no success, an
 * event it listed under `failed`, or a namespace it does not declare. `name`
 * is the code (`http_403`, `event_failed`, `namespace_unknown`) — never its
 * text.
 */
export class RealtimePublishError extends Error {
	readonly status: number | null

	constructor(code: string, status: number | null) {
		super(`AppSync Events refused the publish: ${code}`)
		this.name = code
		this.status = status
	}
}

/** The region of an Event API endpoint's own host; `undefined` for a custom domain. */
export function regionOfEndpoint(endpoint: string): string | undefined {
	return APPSYNC_HOST.exec(new URL(endpoint).hostname)?.[1]
}

type Signer = {
	sign(request: {
		body: string
		headers: Record<string, string>
		hostname: string
		method: string
		path: string
		protocol: string
	}): Promise<{
		headers: Record<string, string>
	}>
}

/**
 * Publishes to AppSync Events through its HTTP endpoint, signed with IAM:
 * `POST <endpoint>` (`…/event`) with
 * `{ channel, events: ['<event as JSON>'] }` — the channel as given, its
 * first segment the namespace (`/user/usr-1`, `/chat/conversation/cnv-1`),
 * SigV4 for the service `appsync` in the given region (else the one of the
 * endpoint's AWS host), with the process' credentials (the task role on
 * ECS, the function's on Lambda). The endpoint is any `http://` or
 * `https://` URL ending in `/event`, like an AWS SDK `endpoint` override:
 * an emulator on plain HTTP is signed the same way.
 *
 * The signer (`@smithy/signature-v4`, `@smithy/hash-node`) and the
 * credential chain (`@aws-sdk/credential-provider-node`) are optional
 * peers, loaded on the first publish — a process that never publishes
 * (the authorizer) never loads them.
 *
 * AppSync answers 200 with `{ successful, failed }`: an event under
 * `failed` throws, as does any other status (`RealtimePublishError`).
 */
export class AppSyncRealtimePublisher implements NotificationRealtimePublisher {
	readonly name = 'appsync'
	private readonly _url: URL
	private readonly _region: string
	private readonly _fetch: typeof fetch
	private _signer: Promise<Signer> | undefined

	constructor(private readonly _options: AppSyncRealtimePublisherOptions) {
		let url: URL

		try {
			url = new URL(_options.endpoint)
		} catch {
			throw new Error(
				'[realtime] REALTIME_EVENTS_ENDPOINT is no URL — https://<id>.appsync-api.<region>.amazonaws.com/event',
			)
		}

		if (
			(url.protocol !== 'https:' && url.protocol !== 'http:') ||
			!url.pathname.endsWith('/event')
		) {
			throw new Error(
				'[realtime] REALTIME_EVENTS_ENDPOINT must be an http or https endpoint ending in /event',
			)
		}

		for (const namespace of _options.namespaces ?? []) {
			if (!NAMESPACE_PATTERN.test(namespace)) {
				throw new Error(
					`[realtime] REALTIME_EVENTS_NAMESPACES names "${namespace}" — letters, digits and dashes`,
				)
			}
		}

		const region =
			_options.region?.trim() || regionOfEndpoint(_options.endpoint)

		if (!region) {
			throw new Error(
				'[realtime] the region of REALTIME_EVENTS_ENDPOINT cannot be read from its host — set REALTIME_EVENTS_REGION (realtime.region)',
			)
		}

		this._url = url
		this._region = region
		this._fetch = _options.fetch ?? globalThis.fetch
	}

	async publish(input: {
		channel: string
		event: RealtimeEvent
	}): Promise<void> {
		const namespaces = this._options.namespaces

		if (
			namespaces &&
			namespaces.length > 0 &&
			!namespaces.includes(realtimeNamespaceOf(input.channel))
		) {
			throw new RealtimePublishError('namespace_unknown', null)
		}

		const body = JSON.stringify({
			channel: input.channel,
			events: [
				JSON.stringify(input.event),
			],
		})
		const signer = await this._loadSigner()
		const signed = await signer.sign({
			body,
			headers: {
				'content-type': 'application/json',
				host: this._url.host,
			},
			hostname: this._url.hostname,
			method: 'POST',
			path: this._url.pathname,
			protocol: this._url.protocol,
		})
		// The fetch sets Host itself, the same value that was signed.
		const { host: _host, ...headers } = signed.headers
		const response = await this._fetch(this._url, {
			body,
			headers,
			method: 'POST',
			signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MILLISECONDS),
		})

		if (!response.ok) {
			throw new RealtimePublishError(`http_${response.status}`, response.status)
		}

		const answer = (await response.json().catch(() => ({}))) as {
			failed?: unknown[]
		}

		if (Array.isArray(answer.failed) && answer.failed.length > 0) {
			throw new RealtimePublishError('event_failed', response.status)
		}
	}

	/** The SigV4 signer, built once from the optional peers. */
	private _loadSigner(): Promise<Signer> {
		this._signer ??= (async () => {
			const [{ SignatureV4 }, { Hash }] = await Promise.all([
				import('@smithy/signature-v4'),
				import('@smithy/hash-node'),
			])
			const credentials =
				this._options.credentials ??
				(await import('@aws-sdk/credential-provider-node')).defaultProvider()

			return new SignatureV4({
				credentials,
				region: this._region,
				service: 'appsync',
				sha256: Hash.bind(null, 'sha256'),
			}) as unknown as Signer
		})().catch((error: unknown) => {
			this._signer = undefined

			throw error
		})

		return this._signer
	}
}
