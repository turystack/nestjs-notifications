import { generateKeyPairSync, verify } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import {
	FCM_MESSAGING_SCOPE,
	FcmPushSender,
	GOOGLE_OAUTH_TOKEN_URL,
	parseFcmServiceAccount,
} from '@/push/fcm.push-sender.js'
import type { NotificationPushMessage } from '@/push/push.types.js'

const keys = generateKeyPairSync('rsa', {
	modulusLength: 2048,
})
const serviceAccount = {
	client_email: 'push@acme-prd.iam.gserviceaccount.com',
	private_key: keys.privateKey
		.export({
			format: 'pem',
			type: 'pkcs8',
		})
		.toString(),
	project_id: 'acme-prd',
	type: 'service_account',
}

const SEND_URL = 'https://fcm.googleapis.com/v1/projects/acme-prd/messages:send'

function message(
	overrides: Partial<NotificationPushMessage> = {},
): NotificationPushMessage {
	return {
		body: 'Bike 12m',
		device: {
			audience: 'member',
			created_at: new Date(0),
			invalidated_at: null,
			platform: 'fcm',
			push_device_id: 'npd_1',
			revoked_at: null,
			session_id: null,
			token: 'bk3RNwTe3H0:CI2k',
			user_id: 'usr_1',
		},
		notification_id: 'ntf_1',
		open: '/custody/stays/cst_1',
		title: 'Stay received',
		topic: 'custody.stay_received',
		...overrides,
	}
}

function json(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		headers: {
			'content-type': 'application/json',
		},
		status,
	})
}

/** A fetch standing for Google: the token endpoint, then the send's answers in order. */
function google(sendAnswers: Response[], tokenAnswer?: () => Response) {
	const calls: {
		body: string
		headers: Record<string, string>
		url: string
	}[] = []
	const fetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
		calls.push({
			body: String(init?.body),
			headers: init?.headers as Record<string, string>,
			url: String(url),
		})

		if (String(url) === GOOGLE_OAUTH_TOKEN_URL) {
			return (
				tokenAnswer?.() ??
				json(200, {
					access_token: `ya29.token-${calls.length}`,
					expires_in: 3600,
					token_type: 'Bearer',
				})
			)
		}

		return sendAnswers.shift() as Response
	})

	return {
		calls,
		fetch: fetch as unknown as typeof globalThis.fetch,
	}
}

describe('FcmPushSender', () => {
	it('exchanges a signed RS256 assertion for a token, then sends the v1 message', async () => {
		const { calls, fetch } = google([
			json(200, {
				name: 'projects/acme-prd/messages/0:1500415314455276',
			}),
		])
		const sender = new FcmPushSender({
			fetch,
			now: () => 1_767_225_600_000,
			serviceAccount: JSON.stringify(serviceAccount),
		})

		expect(await sender.send(message())).toEqual({
			outcome: 'sent',
			provider_message_id: 'projects/acme-prd/messages/0:1500415314455276',
		})

		const [tokenCall, sendCall] = calls
		const form = new URLSearchParams(tokenCall?.body)
		const [header, claims, signature] = String(form.get('assertion')).split(
			'.',
		) as [
			string,
			string,
			string,
		]

		expect(tokenCall?.headers['content-type']).toBe(
			'application/x-www-form-urlencoded',
		)
		expect(form.get('grant_type')).toBe(
			'urn:ietf:params:oauth:grant-type:jwt-bearer',
		)
		expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
			alg: 'RS256',
			typ: 'JWT',
		})
		expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
			aud: GOOGLE_OAUTH_TOKEN_URL,
			exp: 1_767_229_200,
			iat: 1_767_225_600,
			iss: 'push@acme-prd.iam.gserviceaccount.com',
			scope: FCM_MESSAGING_SCOPE,
		})
		expect(
			verify(
				'sha256',
				Buffer.from(`${header}.${claims}`),
				keys.publicKey,
				Buffer.from(signature, 'base64url'),
			),
		).toBe(true)

		expect(sendCall?.url).toBe(SEND_URL)
		expect(sendCall?.headers.authorization).toBe('Bearer ya29.token-1')
		expect(JSON.parse(sendCall?.body ?? '')).toEqual({
			message: {
				data: {
					notification_id: 'ntf_1',
					open: '/custody/stays/cst_1',
					topic: 'custody.stay_received',
				},
				notification: {
					body: 'Bike 12m',
					title: 'Stay received',
				},
				token: 'bk3RNwTe3H0:CI2k',
			},
		})
	})

	it('keeps the token until a minute before it expires, and leaves null data out', async () => {
		let now = 1_767_225_600_000
		const { calls, fetch } = google([
			json(200, {}),
			json(200, {}),
			json(200, {}),
		])
		const sender = new FcmPushSender({
			fetch,
			now: () => now,
			serviceAccount,
		})

		expect(
			await sender.send(
				message({
					notification_id: null,
					open: null,
				}),
			),
		).toEqual({
			outcome: 'sent',
			provider_message_id: null,
		})
		now += 3_539_000
		await sender.send(message())
		now += 1000
		await sender.send(message())

		expect(calls.map((call) => call.url)).toEqual([
			GOOGLE_OAUTH_TOKEN_URL,
			SEND_URL,
			SEND_URL,
			GOOGLE_OAUTH_TOKEN_URL,
			SEND_URL,
		])
		expect(JSON.parse(calls[1]?.body ?? '').message.data).toEqual({
			topic: 'custody.stay_received',
		})
	})

	it('answers invalid_token on UNREGISTERED and on INVALID_ARGUMENT about the token', async () => {
		const { fetch } = google([
			json(404, {
				error: {
					code: 404,
					details: [
						{
							'@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
							errorCode: 'UNREGISTERED',
						},
					],
					message: 'Requested entity was not found.',
					status: 'NOT_FOUND',
				},
			}),
			json(400, {
				error: {
					code: 400,
					details: [
						{
							'@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
							errorCode: 'INVALID_ARGUMENT',
						},
					],
					message:
						'The registration token is not a valid FCM registration token',
					status: 'INVALID_ARGUMENT',
				},
			}),
			json(400, {
				error: {
					code: 400,
					details: [
						{
							'@type': 'type.googleapis.com/google.rpc.BadRequest',
							fieldViolations: [
								{
									field: 'message.token',
								},
							],
						},
					],
					status: 'INVALID_ARGUMENT',
				},
			}),
		])
		const sender = new FcmPushSender({
			fetch,
			serviceAccount,
		})

		for (const reason of [
			'UNREGISTERED',
			'INVALID_ARGUMENT',
			'INVALID_ARGUMENT',
		]) {
			expect(await sender.send(message())).toEqual({
				outcome: 'invalid_token',
				reason,
			})
		}
	})

	it('throws any other refusal named by Google’s code, and drops the token on a 401', async () => {
		const { calls, fetch } = google([
			json(400, {
				error: {
					details: [
						{
							'@type': 'type.googleapis.com/google.rpc.BadRequest',
							fieldViolations: [
								{
									field: 'message.data[0].value',
								},
							],
						},
					],
					message: 'Invalid value',
					status: 'INVALID_ARGUMENT',
				},
			}),
			json(503, {
				error: {
					status: 'UNAVAILABLE',
				},
			}),
			json(401, {
				error: {
					status: 'UNAUTHENTICATED',
				},
			}),
			new Response('oops', {
				status: 500,
			}),
			json(200, {}),
		])
		const sender = new FcmPushSender({
			fetch,
			serviceAccount,
		})

		await expect(sender.send(message())).rejects.toMatchObject({
			name: 'INVALID_ARGUMENT',
			provider: 'fcm',
			status: 400,
		})
		await expect(sender.send(message())).rejects.toMatchObject({
			name: 'UNAVAILABLE',
		})
		await expect(sender.send(message())).rejects.toMatchObject({
			name: 'UNAUTHENTICATED',
		})
		await expect(sender.send(message())).rejects.toMatchObject({
			name: 'http_500',
		})
		await sender.send(message())

		expect(
			calls.filter((call) => call.url === GOOGLE_OAUTH_TOKEN_URL),
		).toHaveLength(2)
	})

	it('throws when the token is refused, and on a timeout or an unreachable host', async () => {
		const refused = new FcmPushSender({
			fetch: google([], () =>
				json(400, {
					error: 'invalid_grant',
				}),
			).fetch,
			serviceAccount,
		})

		await expect(refused.send(message())).rejects.toMatchObject({
			name: 'oauth_400',
		})

		const timedOut = new FcmPushSender({
			fetch: (async () => {
				throw new DOMException('timed out', 'TimeoutError')
			}) as never,
			serviceAccount,
		})

		await expect(timedOut.send(message())).rejects.toMatchObject({
			name: 'timeout',
		})

		const unreachable = new FcmPushSender({
			fetch: (async () => {
				throw new TypeError('fetch failed')
			}) as never,
			serviceAccount,
		})

		await expect(unreachable.send(message())).rejects.toMatchObject({
			name: 'unreachable',
		})
	})
})

describe('FcmPushSender at the edges of the contract', () => {
	it('sends through the global fetch, within the ten seconds of its default budget', async () => {
		const { calls, fetch } = google([
			json(200, {
				name: 'projects/acme-prd/messages/1',
			}),
		])
		const timeout = vi.spyOn(AbortSignal, 'timeout')

		vi.stubGlobal('fetch', fetch)

		try {
			const sender = new FcmPushSender({
				serviceAccount,
			})

			expect(await sender.send(message())).toEqual({
				outcome: 'sent',
				provider_message_id: 'projects/acme-prd/messages/1',
			})
			expect(calls.map((call) => call.url)).toEqual([
				GOOGLE_OAUTH_TOKEN_URL,
				SEND_URL,
			])
			expect(timeout.mock.calls).toEqual([
				[
					10_000,
				],
				[
					10_000,
				],
			])
		} finally {
			vi.unstubAllGlobals()
			timeout.mockRestore()
		}
	})

	it('counts a delivery Google accepted with an unreadable body as sent', async () => {
		const sender = new FcmPushSender({
			fetch: google([
				new Response('not json', {
					status: 200,
				}),
			]).fetch,
			serviceAccount,
		})

		expect(await sender.send(message())).toEqual({
			outcome: 'sent',
			provider_message_id: null,
		})
	})

	it('asks for a new token on every send when Google names no lifetime', async () => {
		const { calls, fetch } = google(
			[
				json(200, {}),
				json(200, {}),
			],
			() =>
				json(200, {
					access_token: 'ya29.unlimited',
				}),
		)
		const sender = new FcmPushSender({
			fetch,
			serviceAccount,
		})

		await sender.send(message())
		await sender.send(message())

		expect(
			calls.filter((call) => call.url === GOOGLE_OAUTH_TOKEN_URL),
		).toHaveLength(2)
	})

	it('refuses a token answer that is no JSON, and one with no token', async () => {
		for (const answer of [
			() =>
				new Response('<html>', {
					status: 502,
				}),
			() => json(200, {}),
		]) {
			const { calls, fetch } = google([], answer)
			const sender = new FcmPushSender({
				fetch,
				serviceAccount,
			})

			await expect(sender.send(message())).rejects.toMatchObject({
				name: expect.stringMatching(/^oauth_(502|200)$/),
				provider: 'fcm',
			})
			expect(calls).toHaveLength(1)
		}
	})

	it('does not blame the device for an INVALID_ARGUMENT with no detail', async () => {
		const sender = new FcmPushSender({
			fetch: google([
				json(400, {
					error: {
						status: 'INVALID_ARGUMENT',
					},
				}),
			]).fetch,
			serviceAccount,
		})

		await expect(sender.send(message())).rejects.toMatchObject({
			name: 'INVALID_ARGUMENT',
			status: 400,
		})
	})
})

describe('parseFcmServiceAccount', () => {
	it('reads the JSON and names a missing field, never echoing the key', () => {
		expect(
			parseFcmServiceAccount(JSON.stringify(serviceAccount)).project_id,
		).toBe('acme-prd')
		expect(() => parseFcmServiceAccount('{not json')).toThrow(
			'[push] FCM_SERVICE_ACCOUNT is no JSON',
		)
		expect(() =>
			parseFcmServiceAccount({
				...serviceAccount,
				client_email: ' ',
			}),
		).toThrow('[push] FCM_SERVICE_ACCOUNT has no client_email')
		expect(() => parseFcmServiceAccount(null as never)).toThrow(
			'[push] FCM_SERVICE_ACCOUNT has no client_email',
		)
		expect(
			() =>
				new FcmPushSender({
					serviceAccount: {
						...serviceAccount,
						private_key: 'SECRET',
					},
				}),
		).toThrow('[push] FCM_SERVICE_ACCOUNT private_key is no PEM private key')
	})
})
