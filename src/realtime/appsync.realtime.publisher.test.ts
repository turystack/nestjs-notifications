import { describe, expect, it, vi } from 'vitest'

import {
	AppSyncRealtimePublisher,
	RealtimePublishError,
	regionOfEndpoint,
} from '@/realtime/appsync.realtime.publisher.js'
import { createRealtimePublisher } from '@/realtime/realtime.factory.js'

const ENDPOINT =
	'https://abcdefghijklmnopqrstuvwxyz.appsync-api.us-east-1.amazonaws.com/event'

const credentials = {
	accessKeyId: 'AKIDEXAMPLE',
	secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
	sessionToken: 'session-token',
}

function json(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
	})
}

function publisher(answer: () => Response | Promise<Response>) {
	const fetch = vi.fn(async (_url: URL | string, _init?: RequestInit) =>
		answer(),
	)

	return {
		fetch,
		publisher: new AppSyncRealtimePublisher({
			credentials,
			endpoint: ENDPOINT,
			fetch: fetch as unknown as typeof globalThis.fetch,
			namespaces: [
				'user',
				'chat',
			],
		}),
	}
}

const event = {
	conversation_id: 'cnv_1',
	type: 'message.created',
}

describe('AppSyncRealtimePublisher', () => {
	it('gives up on an AppSync that does not answer in three seconds', async () => {
		const timeout = vi.spyOn(AbortSignal, 'timeout')
		const { fetch, publisher: realtime } = publisher(() => json(200, {}))

		await realtime.publish({
			channel: '/user/usr-1',
			event,
		})

		expect(timeout).toHaveBeenCalledExactlyOnceWith(3_000)
		expect(fetch.mock.calls[0]?.[1]?.signal).toBe(
			timeout.mock.results[0]?.value,
		)
		timeout.mockRestore()
	})

	it('posts one event to the channel as given, signed SigV4 for appsync in the endpoint’s region', async () => {
		const { fetch, publisher: realtime } = publisher(() =>
			json(200, {
				failed: [],
				successful: [
					{
						identifier: 'b7c4',
						index: 0,
					},
				],
			}),
		)

		await realtime.publish({
			channel: '/chat/conversation/cnv-1',
			event,
		})

		const [url, init] = fetch.mock.calls[0] as [
			URL,
			RequestInit & {
				headers: Record<string, string>
			},
		]

		expect(String(url)).toBe(ENDPOINT)
		expect(init.method).toBe('POST')
		expect(JSON.parse(String(init.body))).toEqual({
			channel: '/chat/conversation/cnv-1',
			events: [
				JSON.stringify(event),
			],
		})
		expect(init.headers['content-type']).toBe('application/json')
		expect(init.headers.host).toBeUndefined()
		expect(init.headers['x-amz-security-token']).toBe('session-token')
		expect(init.headers['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/)
		expect(init.headers.authorization).toMatch(
			/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/us-east-1\/appsync\/aws4_request, SignedHeaders=[a-z0-9;-]*host[a-z0-9;-]*, Signature=[0-9a-f]{64}$/,
		)
		expect(realtime.name).toBe('appsync')
	})

	it('refuses a channel of a namespace the API does not declare, before any call', async () => {
		const { fetch, publisher: realtime } = publisher(() => json(200, {}))

		await expect(
			realtime.publish({
				channel: '/orders/ord-1',
				event,
			}),
		).rejects.toMatchObject({
			name: 'namespace_unknown',
		})
		expect(fetch).not.toHaveBeenCalled()

		const anyNamespace = new AppSyncRealtimePublisher({
			credentials,
			endpoint: ENDPOINT,
			fetch: (async () => json(200, {})) as never,
		})

		await expect(
			anyNamespace.publish({
				channel: '/orders/ord-1',
				event,
			}),
		).resolves.toBeUndefined()
	})

	it('throws on an event AppSync lists as failed and a refused status, and lets a lost connection through', async () => {
		await expect(
			publisher(() =>
				json(200, {
					failed: [
						{
							code: 400,
							identifier: 'x',
							index: 0,
						},
					],
					successful: [],
				}),
			).publisher.publish({
				channel: '/user/usr-1',
				event,
			}),
		).rejects.toMatchObject({
			name: 'event_failed',
		})
		await expect(
			publisher(() => json(403, {})).publisher.publish({
				channel: '/user/usr-1',
				event,
			}),
		).rejects.toMatchObject({
			name: 'http_403',
			status: 403,
		})
		await expect(
			publisher(() => {
				throw new TypeError('fetch failed')
			}).publisher.publish({
				channel: '/user/usr-1',
				event,
			}),
		).rejects.toThrow('fetch failed')
		await expect(
			publisher(
				() =>
					new Response('not json', {
						status: 200,
					}),
			).publisher.publish({
				channel: '/user/usr-1',
				event,
			}),
		).resolves.toBeUndefined()
	})

	it('refuses an endpoint, a namespace or a region it cannot use', () => {
		const build = (endpoint: string, namespace = 'user', region?: string) =>
			new AppSyncRealtimePublisher({
				credentials,
				endpoint,
				namespaces: [
					namespace,
				],
				...(region && {
					region,
				}),
			})

		expect(() => build('nope')).toThrow(/is no URL/)
		expect(() =>
			build('ftp://x.appsync-api.us-east-1.amazonaws.com/event'),
		).toThrow(/http or https endpoint ending in \/event/)
		expect(() =>
			build('https://x.appsync-api.us-east-1.amazonaws.com/graphql'),
		).toThrow(/ending in \/event/)
		expect(() => build(ENDPOINT, 'user_space')).toThrow(/NAMESPACES names/)
		expect(() => build('https://realtime.acme.com/event')).toThrow(
			/set REALTIME_EVENTS_REGION/,
		)
		expect(() => build('http://emulator:4580/event')).toThrow(
			/set REALTIME_EVENTS_REGION/,
		)
		expect(() => build('http://emulator:4580/event', 'user', ' ')).toThrow(
			/set REALTIME_EVENTS_REGION/,
		)
		expect(
			build('https://realtime.acme.com/event', 'user', 'sa-east-1'),
		).toBeInstanceOf(AppSyncRealtimePublisher)
		expect(
			build('http://x.appsync-api.eu-west-1.amazonaws.com/event'),
		).toBeInstanceOf(AppSyncRealtimePublisher)
	})

	it('publishes to a plain http endpoint on any host, signed for the region given', async () => {
		const fetch = vi.fn(async (_url: URL | string, _init?: RequestInit) =>
			json(200, {
				failed: [],
				successful: [],
			}),
		)
		const realtime = new AppSyncRealtimePublisher({
			credentials,
			endpoint: 'http://emulator:4580/event',
			fetch: fetch as unknown as typeof globalThis.fetch,
			region: 'us-east-1',
		})

		await realtime.publish({
			channel: '/user/usr-1',
			event,
		})

		const [url, init] = fetch.mock.calls[0] as [
			URL,
			RequestInit & {
				headers: Record<string, string>
			},
		]

		expect(String(url)).toBe('http://emulator:4580/event')
		expect(init.headers.authorization).toMatch(
			/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/us-east-1\/appsync\/aws4_request, /,
		)
	})

	it('signs for the region given over the one of an AWS host', async () => {
		const fetch = vi.fn(async (_url: URL | string, _init?: RequestInit) =>
			json(200, {}),
		)
		const realtime = new AppSyncRealtimePublisher({
			credentials,
			endpoint: ENDPOINT,
			fetch: fetch as unknown as typeof globalThis.fetch,
			region: 'sa-east-1',
		})

		await realtime.publish({
			channel: '/user/usr-1',
			event,
		})

		const [, init] = fetch.mock.calls[0] as [
			URL,
			RequestInit & {
				headers: Record<string, string>
			},
		]

		expect(init.headers.authorization).toMatch(
			/Credential=AKIDEXAMPLE\/\d{8}\/sa-east-1\/appsync\/aws4_request, /,
		)
	})
})

describe('regionOfEndpoint', () => {
	it('reads the region of an Event API host', () => {
		expect(regionOfEndpoint(ENDPOINT)).toBe('us-east-1')
		expect(
			regionOfEndpoint(
				'https://x.appsync-api.cn-north-1.amazonaws.com.cn/event',
			),
		).toBe('cn-north-1')
		expect(regionOfEndpoint('https://realtime.acme.com/event')).toBeUndefined()
	})
})

describe('createRealtimePublisher', () => {
	it('keeps the local outbox without an endpoint, and builds AppSync with one', () => {
		expect(createRealtimePublisher(undefined)).toBeUndefined()
		expect(
			createRealtimePublisher({
				endpoint: ' ',
			}),
		).toBeUndefined()
		expect(
			createRealtimePublisher({
				credentials,
				endpoint: ENDPOINT,
			}),
		).toBeInstanceOf(AppSyncRealtimePublisher)
	})
})
