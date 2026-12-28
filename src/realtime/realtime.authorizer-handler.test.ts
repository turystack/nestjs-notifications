import 'reflect-metadata'

import { Injectable, Module } from '@nestjs/common'
import {
	AccessModule,
	type AccessProfile,
	type AccessProfileResolver,
	AccessTokenService,
} from '@turystack/nestjs-access'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
	createRealtimeAuthorizerHandler,
	type RealtimeRoomAuthorizer,
	type RealtimeRoomSubscription,
} from '@/realtime/realtime.authorizer-handler.js'
import {
	realtimeChannel,
	userRealtimeChannel,
} from '@/realtime/realtime.publisher.js'

const SECRET = 'realtime-authorizer-secret-with-32-characters'
const USER_ID = 'usr_ana'

/** The sessions alive and who sits in each conversation: the app's database. */
const database = {
	members: new Map<string, string[]>(),
	sessions: new Set<string>(),
}

@Injectable()
class ProfileResolver implements AccessProfileResolver {
	async resolveProfile(
		userId: string,
		_workspaceId?: string,
		sessionId?: string,
	): Promise<AccessProfile | null> {
		return sessionId && database.sessions.has(sessionId)
			? {
					organization_id: 'org_1',
					session_id: sessionId,
					user_id: userId,
				}
			: null
	}
}

@Injectable()
class ConversationRoomAuthorizer implements RealtimeRoomAuthorizer {
	async canSubscribe({ id, profile }: RealtimeRoomSubscription) {
		return database.members.get(id)?.includes(profile.user_id) ?? false
	}
}

@Module({
	imports: [
		AccessModule.register({
			permissions: {},
			profileResolver: ProfileResolver,
			secret: SECRET,
		}),
	],
	providers: [
		ConversationRoomAuthorizer,
	],
})
class RealtimeAuthorizerModule {}

async function token(sessionId?: string, secret = SECRET) {
	const { access_token } = await new AccessTokenService({
		permissions: {},
		secret,
	}).issueAccessToken(USER_ID, {
		...(sessionId && {
			sessionId,
		}),
	})

	return access_token
}

const connect = (authorizationToken: string | null) => ({
	authorizationToken,
	requestContext: {
		operation: 'EVENT_CONNECT',
	},
})

const subscribe = (authorizationToken: string, channel: string) => ({
	authorizationToken,
	requestContext: {
		channel,
		channelNamespaceName: channel.split('/')[1] as string,
		operation: 'EVENT_SUBSCRIBE',
	},
})

const refused = {
	isAuthorized: false,
	ttlOverride: 60,
}

beforeEach(() => {
	database.sessions = new Set([
		'ses_1',
	])
	database.members = new Map([
		[
			'cnv_1',
			[
				USER_ID,
			],
		],
	])
})

describe('createRealtimeAuthorizerHandler, over a Nest module', () => {
	const handler = createRealtimeAuthorizerHandler({
		module: RealtimeAuthorizerModule,
		rooms: {
			'chat/conversation': ConversationRoomAuthorizer,
		},
	})
	const room = realtimeChannel('chat', 'conversation', 'cnv_1')

	it('connects a live session, naming the person to the handlers', async () => {
		await expect(
			handler(connect(`Bearer ${await token('ses_1')}`)),
		).resolves.toEqual({
			handlerContext: {
				user_id: USER_ID,
			},
			isAuthorized: true,
			ttlOverride: 60,
		})
	})

	it.each([
		{
			case: 'no token',
			sent: async () => null,
		},
		{
			case: 'a string that is no token',
			sent: async () => 'not-a-token',
		},
		{
			case: 'a token another secret signed',
			sent: () => token('ses_1', 'another-secret-with-32-characters-at-least'),
		},
		{
			case: 'a token without a session, which nothing could revoke',
			sent: () => token(),
		},
		{
			case: 'a session revoked since the sign-in',
			sent: () => token('ses_revoked'),
		},
	])('refuses $case', async ({ sent }) => {
		await expect(handler(connect(await sent()))).resolves.toEqual(refused)
	})

	it('asks the room to its domain, by the decoded id', async () => {
		const sent = await token('ses_1')

		expect((await handler(subscribe(sent, room))).isAuthorized).toBe(true)

		// Out of the conversation, the next subscribe is refused.
		database.members.set('cnv_1', [])

		await expect(handler(subscribe(sent, room))).resolves.toEqual(refused)
	})

	it('leaves the person their own channel, and nobody else’s', async () => {
		const sent = await token('ses_1')

		expect(
			(await handler(subscribe(sent, userRealtimeChannel(USER_ID))))
				.isAuthorized,
		).toBe(true)
		await expect(
			handler(subscribe(sent, userRealtimeChannel('usr_bia'))),
		).resolves.toEqual(refused)
	})

	it.each([
		'/chat/group/cnv-1',
		'/chat/conversation',
		'/chat/conversation/cnv-1/typing',
		'/billing/conversation/cnv-1',
	])('refuses %s, which is no room it knows', async (channel) => {
		await expect(
			handler(subscribe(await token('ses_1'), channel)),
		).resolves.toEqual(refused)
	})
})

describe('the boot of the authorizer', () => {
	it('happens once, on the first token, and again after one that failed', async () => {
		const module = vi
			.fn<() => Promise<typeof RealtimeAuthorizerModule>>()
			.mockRejectedValueOnce(new Error('database unreachable'))
			.mockResolvedValue(RealtimeAuthorizerModule)
		const handler = createRealtimeAuthorizerHandler({
			module,
			ttlSeconds: 5,
		})

		await expect(handler(connect(null))).resolves.toEqual({
			isAuthorized: false,
			ttlOverride: 5,
		})
		expect(module).not.toHaveBeenCalled()

		const sent = await token('ses_1')

		await expect(handler(connect(sent))).rejects.toThrow('database unreachable')
		expect((await handler(connect(sent))).isAuthorized).toBe(true)
		expect((await handler(connect(sent))).isAuthorized).toBe(true)
		expect(module).toHaveBeenCalledTimes(2)
	})

	it('refuses a room key that names no kind', () => {
		expect(() =>
			createRealtimeAuthorizerHandler({
				module: RealtimeAuthorizerModule,
				rooms: {
					chat: ConversationRoomAuthorizer,
				},
			}),
		).toThrow('a room is <namespace>/<kind>')
	})
})
