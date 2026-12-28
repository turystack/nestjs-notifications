import {
	type AppSyncCredentialsProvider,
	AppSyncRealtimePublisher,
} from '@/realtime/appsync.realtime.publisher.js'

/** The realtime channel of `NotificationsModule.forRoot`. */
export type RealtimeChannelOptions = {
	/**
	 * `REALTIME_EVENTS_ENDPOINT`: an `http://` or `https://` URL ending in
	 * `/event`. Unset or blank: the local realtime outbox.
	 */
	endpoint?: string
	/** `REALTIME_EVENTS_NAMESPACES`: the namespaces the Event API declares. */
	namespaces?: readonly string[]
	/**
	 * `REALTIME_EVENTS_REGION`: the signing region. Default: read from the
	 * endpoint's AWS host; any other host needs it.
	 */
	region?: string
	/** Default: the AWS SDK's default provider chain. */
	credentials?: AppSyncCredentialsProvider
	/** Replaces the global `fetch` — a test's. */
	fetch?: typeof fetch
}

/**
 * The publisher `realtime` options name: the AppSync Events one with an
 * endpoint, `undefined` without — the module then keeps the local outbox.
 *
 * @throws {Error} on an endpoint or a namespace the publisher refuses
 * (see {@link AppSyncRealtimePublisher}).
 */
export function createRealtimePublisher(
	options: RealtimeChannelOptions | undefined,
): AppSyncRealtimePublisher | undefined {
	const endpoint = options?.endpoint?.trim()

	if (!endpoint) {
		return undefined
	}

	return new AppSyncRealtimePublisher({
		...options,
		endpoint,
	})
}
