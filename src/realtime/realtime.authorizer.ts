import {
	isRealtimeChannel,
	realtimeNamespaceOf,
	USER_REALTIME_NAMESPACE,
	userRealtimeChannel,
} from '@/realtime/realtime.publisher.js'

/** What AppSync Events hands a Lambda authorizer (`AWS_LAMBDA` mode). */
export type RealtimeAuthorizerEvent = {
	/** What the client sent as its authorization (the `Authorization` header). */
	authorizationToken?: string | null
	requestContext: {
		accountId?: string
		apiId?: string
		/** The full channel, namespace first (`/chat/conversation/cnv-1`); `null` on `EVENT_CONNECT`. */
		channel?: string | null
		/** The channel's namespace; `null` on `EVENT_CONNECT`. */
		channelNamespaceName?: string | null
		operation: 'EVENT_CONNECT' | 'EVENT_PUBLISH' | 'EVENT_SUBSCRIBE' | string
		requestId?: string
	}
	requestHeaders?: Record<string, string>
}

/** What the authorizer answers AppSync. */
export type RealtimeAuthorizerResult = {
	/** Strings only, flat: visible to the namespace's handlers. */
	handlerContext?: Record<string, string>
	isAuthorized: boolean
	/** Seconds AppSync may cache this answer; `0` never. */
	ttlOverride?: number
}

export type RealtimeAuthorizerOptions = {
	/**
	 * The session check of the app — the same an API route runs
	 * (`nestjs-oauth`): the person behind the token, or `null` for a token
	 * that is no session (expired, revoked, malformed). A throw refuses too.
	 */
	verifyToken: (token: string) => Promise<{
		user_id: string
	} | null>
	/**
	 * Whether the person may subscribe to a channel of a namespace other
	 * than `user` — a conversation's room (`/chat/conversation/cnv-1`, the
	 * `chat` namespace), whose membership only the app knows. Unset, every
	 * such channel is refused.
	 */
	authorizeSubscribe?: (input: {
		/** The full channel, namespace first. */
		channel: string
		namespace: string
		user_id: string
	}) => Promise<boolean>
	/**
	 * Seconds AppSync may reuse an answer (`ttlOverride`). Unset, the API's
	 * own setting (none, as `@turystack/infra` creates it). Short — a member
	 * who left a room keeps it until the cache expires.
	 */
	ttlSeconds?: number
}

/** The token as sent: a `Bearer ` prefix is the client's habit, not the token. */
function tokenOf(event: RealtimeAuthorizerEvent): string | undefined {
	const raw = event.authorizationToken?.trim()

	if (!raw) {
		return undefined
	}

	return raw.replace(/^bearer\s+/i, '') || undefined
}

/**
 * The Lambda handler of AppSync Events' `AWS_LAMBDA` authorization: the
 * WebSocket of the native apps connects and subscribes with the same
 * access token the app sends to the API.
 *
 * - `EVENT_CONNECT` — authorized when `verifyToken` names a person.
 * - `EVENT_SUBSCRIBE` — the token again (a session revoked since the
 *   connect is refused here), then the channel, whose first segment is
 *   its namespace: in `user`, only the person's own `/user/{user_id}`; in
 *   any other (`chat`), only when `authorizeSubscribe` says so. A wildcard
 *   never, nor a channel whose namespace is not the one AppSync names
 *   (`channelNamespaceName`).
 * - `EVENT_PUBLISH` — never: only the API and the workers publish, with IAM.
 *
 * AppSync keeps a subscription it accepted until the socket closes: a
 * member removed from a room still hears it until the app reconnects (or
 * the cached answer, `ttlSeconds`, expires and the next subscribe is
 * checked). So a room's events carry ids only, never a message's text —
 * the app reads it through the API, which checks membership on each read.
 *
 * @example
 * ```ts
 * // apps/workers/src/realtime-authorizer.ts → dist/realtime-authorizer.mjs
 * export const handler = createRealtimeAuthorizer({
 *   verifyToken: async (token) => sessions.verify(token),
 *   authorizeSubscribe: async ({ user_id, namespace, channel }) =>
 *     namespace === 'chat' && chatRooms.canHear(user_id, channel),
 * })
 * ```
 */
export function createRealtimeAuthorizer(
	options: RealtimeAuthorizerOptions,
): (event: RealtimeAuthorizerEvent) => Promise<RealtimeAuthorizerResult> {
	const answer = (
		isAuthorized: boolean,
		userId?: string,
	): RealtimeAuthorizerResult => ({
		...(isAuthorized &&
			userId && {
				handlerContext: {
					user_id: userId,
				},
			}),
		isAuthorized,
		...(options.ttlSeconds !== undefined && {
			ttlOverride: options.ttlSeconds,
		}),
	})

	return async (event) => {
		const operation = event?.requestContext?.operation

		if (operation !== 'EVENT_CONNECT' && operation !== 'EVENT_SUBSCRIBE') {
			return answer(false)
		}

		const token = tokenOf(event)

		if (!token) {
			return answer(false)
		}

		const identity = await options.verifyToken(token)

		if (!identity?.user_id) {
			return answer(false)
		}

		if (operation === 'EVENT_CONNECT') {
			return answer(true, identity.user_id)
		}

		const channel = event.requestContext.channel

		if (!isRealtimeChannel(channel)) {
			return answer(false)
		}

		const namespace = realtimeNamespaceOf(channel)
		const named = event.requestContext.channelNamespaceName

		if (named && named !== namespace) {
			return answer(false)
		}

		if (namespace === USER_REALTIME_NAMESPACE) {
			return answer(
				channel === userRealtimeChannel(identity.user_id),
				identity.user_id,
			)
		}

		const allowed =
			(await options.authorizeSubscribe?.({
				channel,
				namespace,
				user_id: identity.user_id,
			})) === true

		return answer(allowed, identity.user_id)
	}
}
