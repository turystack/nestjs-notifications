/**
 * A push provider refused or could not take a push for a reason that may
 * pass — a 5xx, a throttle, an expired provider token, a timeout — or one
 * the app must fix (a payload too large, a wrong bundle id). Thrown, so the
 * delivery is retried and, past `maxReceive`, lands in the DLQ. `name` is
 * the provider's code (`ServiceUnavailable`, `UNAVAILABLE`, `timeout`): the
 * worker records it as the failure's cause — never the provider's text.
 */
export class PushProviderError extends Error {
	/** `'apns'` or `'fcm'`. */
	readonly provider: string
	/** The HTTP status; `null` when none came back. */
	readonly status: number | null

	constructor(provider: string, code: string, status: number | null) {
		super(`${provider} refused the push: ${code}`)
		this.name = code
		this.provider = provider
		this.status = status
	}
}
