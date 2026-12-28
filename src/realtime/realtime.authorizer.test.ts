import { describe, expect, it, vi } from 'vitest'

import {
	createRealtimeAuthorizer,
	type RealtimeAuthorizerEvent,
} from '@/realtime/realtime.authorizer.js'

function request(
	operation: string,
	channel: string | null = null,
	token: string | null = 'Bearer good-token',
	channelNamespaceName: string | null = channel
		? (channel.split('/')[1] ?? null)
		: null,
): RealtimeAuthorizerEvent {
	return {
		authorizationToken: token,
		requestContext: {
			accountId: '111122223333',
			apiId: 'api',
			channel,
			channelNamespaceName,
			operation,
			requestId: 'r',
		},
		requestHeaders: {},
	}
}

const verifyToken = vi.fn(async (token: string) =>
	token === 'good-token'
		? {
				user_id: 'usr_ana',
			}
		: null,
)

describe('createRealtimeAuthorizer', () => {
	it('connects a valid session and names the person to the handlers', async () => {
		const authorize = createRealtimeAuthorizer({
			verifyToken,
		})

		expect(await authorize(request('EVENT_CONNECT'))).toEqual({
			handlerContext: {
				user_id: 'usr_ana',
			},
			isAuthorized: true,
		})
		expect(verifyToken).toHaveBeenLastCalledWith('good-token')
	})

	it('refuses a missing, blank or unknown token', async () => {
		const authorize = createRealtimeAuthorizer({
			verifyToken,
		})

		for (const token of [
			null,
			'  ',
			'Bearer ',
			'bad',
		]) {
			expect(await authorize(request('EVENT_CONNECT', null, token))).toEqual({
				isAuthorized: false,
			})
		}
	})

	it('in the user namespace, subscribes the person to their own channel only, never asking the app', async () => {
		const authorizeSubscribe = vi.fn(async () => true)
		const authorize = createRealtimeAuthorizer({
			authorizeSubscribe,
			verifyToken,
		})

		expect(
			await authorize(request('EVENT_SUBSCRIBE', '/user/usr-ana')),
		).toMatchObject({
			isAuthorized: true,
		})
		expect(
			await authorize(request('EVENT_SUBSCRIBE', '/user/usr-bia')),
		).toMatchObject({
			isAuthorized: false,
		})
		expect(
			await authorize(request('EVENT_SUBSCRIBE', '/user/usr-ana/extra')),
		).toMatchObject({
			isAuthorized: false,
		})
		expect(authorizeSubscribe).not.toHaveBeenCalled()
	})

	it('in any other namespace, asks the app — a room', async () => {
		const authorizeSubscribe = vi.fn(
			async (input: { channel: string; namespace: string; user_id: string }) =>
				input.namespace === 'chat' &&
				input.channel === '/chat/conversation/cnv-1',
		)
		const authorize = createRealtimeAuthorizer({
			authorizeSubscribe,
			verifyToken,
		})

		expect(
			await authorize(request('EVENT_SUBSCRIBE', '/chat/conversation/cnv-1')),
		).toMatchObject({
			isAuthorized: true,
		})
		expect(authorizeSubscribe).toHaveBeenCalledWith({
			channel: '/chat/conversation/cnv-1',
			namespace: 'chat',
			user_id: 'usr_ana',
		})
		expect(
			await authorize(request('EVENT_SUBSCRIBE', '/chat/conversation/cnv-2')),
		).toMatchObject({
			isAuthorized: false,
		})
	})

	it('refuses a wildcard, no channel, a namespace AppSync does not name, and every room without authorizeSubscribe', async () => {
		const authorize = createRealtimeAuthorizer({
			verifyToken,
		})

		for (const event of [
			request('EVENT_SUBSCRIBE', '/user/*'),
			request('EVENT_SUBSCRIBE', '/chat/*'),
			request('EVENT_SUBSCRIBE', null),
			request('EVENT_SUBSCRIBE', '/user/usr-ana', 'Bearer good-token', 'chat'),
			request('EVENT_SUBSCRIBE', '/chat/conversation/cnv-1'),
		]) {
			expect(await authorize(event)).toEqual({
				isAuthorized: false,
			})
		}
	})

	it('never lets a client publish, and refuses an unknown operation', async () => {
		const authorize = createRealtimeAuthorizer({
			authorizeSubscribe: async () => true,
			verifyToken,
		})

		expect(await authorize(request('EVENT_PUBLISH', '/user/usr-ana'))).toEqual({
			isAuthorized: false,
		})
		expect(await authorize(request('SOMETHING'))).toEqual({
			isAuthorized: false,
		})
		expect(await authorize({} as never)).toEqual({
			isAuthorized: false,
		})
	})

	it('answers the configured cache lifetime on every answer', async () => {
		const authorize = createRealtimeAuthorizer({
			ttlSeconds: 60,
			verifyToken,
		})

		expect(await authorize(request('EVENT_CONNECT'))).toMatchObject({
			isAuthorized: true,
			ttlOverride: 60,
		})
		expect(await authorize(request('EVENT_CONNECT', null, 'bad'))).toEqual({
			isAuthorized: false,
			ttlOverride: 60,
		})
	})
})
