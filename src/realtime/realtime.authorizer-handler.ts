import type {
	DynamicModule,
	ForwardReference,
	INestApplicationContext,
	Type,
} from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import {
	ACCESS_PROFILE_RESOLVER,
	type AccessProfile,
	type AccessProfileResolver,
	AccessTokenService,
} from '@turystack/nestjs-access'

import {
	createRealtimeAuthorizer,
	type RealtimeAuthorizerEvent,
	type RealtimeAuthorizerResult,
} from '@/realtime/realtime.authorizer.js'
import { decodeRealtimeSegment } from '@/realtime/realtime.publisher.js'

/** A subscribe to one room, as its authorizer reads it. */
export type RealtimeRoomSubscription = {
	/** The room's id: the channel's last segment, decoded. */
	id: string
	/** The profile behind the token, the one an API route would read. */
	profile: AccessProfile
}

/**
 * Who may hear a room — a provider of the authorizer's module, backed by the
 * domain that owns it. The id comes from the client: parse it before the
 * database reads it.
 */
export interface RealtimeRoomAuthorizer {
	canSubscribe(
		subscription: RealtimeRoomSubscription,
	): boolean | Promise<boolean>
}

export type RealtimeAuthorizerHandlerOptions = {
	/**
	 * The module the Lambda runs on: `AccessModule.register` with the
	 * `ACCESS_SECRET` and the profile resolver of the API, what the resolver
	 * reads (`DatabaseModule`), and the rooms' authorizers. A function is
	 * called on the first invocation, so the environment is read there and
	 * not on import.
	 */
	module:
		| DynamicModule
		| Type
		| (() => DynamicModule | Promise<DynamicModule | Type> | Type)
	/**
	 * The authorizer of each kind of room, by `<namespace>/<kind>`:
	 * `'chat/conversation'` answers for `/chat/conversation/<id>`. Any other
	 * channel is refused, and so is every room when this is unset; `user` is
	 * the person's own and never asked.
	 */
	rooms?: Readonly<Record<string, Type<RealtimeRoomAuthorizer>>>
	/** As {@link createRealtimeAuthorizer}'s `ttlSeconds`. Default 60. */
	ttlSeconds?: number
}

/** Short, for who left a room to stop hearing it soon. */
const DEFAULT_TTL_SECONDS = 60

const ROOM_KEY = /^[A-Za-z0-9-]+\/[A-Za-z0-9-]+$/

/** A class is called with `new`; a plain function builds the module. */
function isClass(value: unknown): value is Type {
	return (
		typeof value === 'function' && /^class\b/.test(String(value).trimStart())
	)
}

/** `/chat/conversation/cnv-1` → its key and id; `undefined` for any other shape. */
function roomOf(channel: string):
	| {
			id: string
			key: string
	  }
	| undefined {
	const [root, namespace, kind, segment, ...rest] = channel.split('/')
	const isRoom =
		root === '' && namespace && kind && segment && rest.length === 0

	return isRoom
		? {
				id: decodeRealtimeSegment(segment),
				key: `${namespace}/${kind}`,
			}
		: undefined
}

/**
 * The whole Lambda of the WebSocket's authorization, over a Nest module: the
 * access token and the live session checked as the API's guard checks them,
 * the person's own channel, and each room asked to its domain.
 *
 * The module boots on the first invocation that needs it and stays for the
 * next ones; a boot that failed rejects that invocation — AppSync refuses —
 * and is tried again on the following one. A token without a session is
 * refused: nothing could revoke it.
 *
 * @example
 * ```ts
 * // apps/workers/src/realtime/realtime-authorizer.ts → dist/realtime-authorizer.mjs
 * export const handler = createRealtimeAuthorizerHandler({
 *   module: realtimeAuthorizerModule,
 *   rooms: { 'chat/conversation': ConversationRoomAuthorizer },
 * })
 * ```
 *
 * @throws {Error} on a room key that is not `<namespace>/<kind>`.
 */
export function createRealtimeAuthorizerHandler(
	options: RealtimeAuthorizerHandlerOptions,
): (event: RealtimeAuthorizerEvent) => Promise<RealtimeAuthorizerResult> {
	const rooms = new Map(Object.entries(options.rooms ?? {}))

	for (const key of rooms.keys()) {
		if (!ROOM_KEY.test(key)) {
			throw new Error(
				`[realtime] rooms names "${key}" — a room is <namespace>/<kind>, as 'chat/conversation'`,
			)
		}
	}

	let booted: Promise<INestApplicationContext> | undefined

	const boot = async (): Promise<INestApplicationContext> => {
		const { module } = options
		const isFactory = typeof module === 'function' && !isClass(module)
		const root = isFactory
			? await (module as () => DynamicModule | Promise<DynamicModule>)()
			: (module as Type | DynamicModule | ForwardReference)

		// A boot failure rejects the invocation instead of ending the process.
		return NestFactory.createApplicationContext(root, {
			abortOnError: false,
		})
	}
	const context = () => {
		booted ??= boot().catch((error: unknown) => {
			booted = undefined

			throw error
		})

		return booted
	}

	return (event) => {
		let profile: AccessProfile | null = null

		const authorize = createRealtimeAuthorizer({
			authorizeSubscribe: async ({ channel }) => {
				const room = roomOf(channel)
				const authorizer = room && rooms.get(room.key)

				if (!authorizer || !profile) {
					return false
				}

				return (await context())
					.get<RealtimeRoomAuthorizer>(authorizer, {
						strict: false,
					})
					.canSubscribe({
						id: room.id,
						profile,
					})
			},
			ttlSeconds: options.ttlSeconds ?? DEFAULT_TTL_SECONDS,
			verifyToken: async (token) => {
				const app = await context()
				const claims = await app
					.get(AccessTokenService, {
						strict: false,
					})
					.verifyAccessToken(token)
					.catch(() => null)

				if (!claims?.session_id) {
					return null
				}

				profile = await app
					.get<AccessProfileResolver>(ACCESS_PROFILE_RESOLVER, {
						strict: false,
					})
					.resolveProfile(
						claims.user_id,
						claims.workspace_id,
						claims.session_id,
					)

				return profile
			},
		})

		return authorize(event)
	}
}
