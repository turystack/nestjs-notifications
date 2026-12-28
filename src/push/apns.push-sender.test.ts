import { generateKeyPairSync, type KeyObject, verify } from 'node:crypto'
import {
	createServer,
	type Http2Server,
	type IncomingHttpHeaders,
} from 'node:http2'
import type { AddressInfo } from 'node:net'

import { afterEach, describe, expect, it } from 'vitest'

import {
	APNS_TOKEN_LIFETIME_MILLISECONDS,
	ApnsPushSender,
} from '@/push/apns.push-sender.js'
import { PushProviderError } from '@/push/push.errors.js'
import type { NotificationPushMessage } from '@/push/push.types.js'

const keys = generateKeyPairSync('ec', {
	namedCurve: 'prime256v1',
})
const privatePem = keys.privateKey
	.export({
		format: 'pem',
		type: 'pkcs8',
	})
	.toString()

type Received = {
	body: string
	headers: IncomingHttpHeaders
}

type Answer = {
	body?: string
	headers?: Record<string, string>
	status: number
}

let server: Http2Server | undefined

/** A plain-text HTTP/2 server standing for APNs: same frames, no TLS. */
async function apns(answer: (received: Received) => Answer | 'hang'): Promise<{
	origin: string
	received: Received[]
}> {
	const received: Received[] = []

	server = createServer((request, response) => {
		const chunks: Buffer[] = []

		request.on('data', (chunk: Buffer) => chunks.push(chunk))
		request.on('end', () => {
			const entry = {
				body: Buffer.concat(chunks).toString('utf8'),
				headers: request.headers,
			}

			received.push(entry)

			const reply = answer(entry)

			if (reply === 'hang') {
				return
			}

			response.writeHead(reply.status, reply.headers)
			response.end(reply.body ?? '')
		})
	})
	await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))

	const { port } = server.address() as AddressInfo

	return {
		origin: `http://127.0.0.1:${port}`,
		received,
	}
}

afterEach(async () => {
	await new Promise<void>((resolve) => {
		if (!server) {
			resolve()
			return
		}

		server.close(() => resolve())
	})
	server = undefined
})

function message(token = 'a1b2c3'): NotificationPushMessage {
	return {
		body: 'Bike 12m',
		device: {
			audience: 'member',
			created_at: new Date(0),
			invalidated_at: null,
			platform: 'apns',
			push_device_id: 'npd_1',
			revoked_at: null,
			session_id: null,
			token,
			user_id: 'usr_1',
		},
		notification_id: 'ntf_1',
		open: '/custody/stays/cst_1',
		title: 'Stay received',
		topic: 'custody.stay_received',
	}
}

function verifyJwt(jwt: string, publicKey: KeyObject) {
	const [header, claims, signature] = jwt.split('.') as [
		string,
		string,
		string,
	]
	const valid = verify(
		'sha256',
		Buffer.from(`${header}.${claims}`),
		{
			dsaEncoding: 'ieee-p1363',
			key: publicKey,
		},
		Buffer.from(signature, 'base64url'),
	)

	return {
		claims: JSON.parse(Buffer.from(claims, 'base64url').toString()),
		header: JSON.parse(Buffer.from(header, 'base64url').toString()),
		valid,
	}
}

function sender(origin: string, now = () => 1_767_225_600_000) {
	return new ApnsPushSender({
		bundleIds: {
			management: 'com.acme.management',
			member: 'com.acme.member',
		},
		keyId: 'ABC123DEFG',
		now,
		origin,
		privateKey: privatePem.replaceAll('\n', '\\n'),
		teamId: 'DEF123GHIJ',
		timeoutMilliseconds: 500,
	})
}

describe('ApnsPushSender', () => {
	it('posts the alert over HTTP/2 with a signed ES256 provider token, and answers the apns-id', async () => {
		const server = await apns(() => ({
			headers: {
				'apns-id': 'eabeae54-14a8-11e5-b60b-1697f925ec7b',
			},
			status: 200,
		}))
		const apnsSender = sender(server.origin)

		const result = await apnsSender.send(message())

		apnsSender.close()
		expect(result).toEqual({
			outcome: 'sent',
			provider_message_id: 'eabeae54-14a8-11e5-b60b-1697f925ec7b',
		})

		const [request] = server.received

		expect(request?.headers[':method']).toBe('POST')
		expect(request?.headers[':path']).toBe('/3/device/a1b2c3')
		expect(request?.headers['apns-topic']).toBe('com.acme.member')
		expect(request?.headers['apns-push-type']).toBe('alert')
		expect(request?.headers['apns-priority']).toBe('10')
		expect(JSON.parse(request?.body ?? '')).toEqual({
			aps: {
				alert: {
					body: 'Bike 12m',
					title: 'Stay received',
				},
				sound: 'default',
			},
			notification_id: 'ntf_1',
			open: '/custody/stays/cst_1',
			topic: 'custody.stay_received',
		})

		const authorization = String(request?.headers.authorization)

		expect(authorization.startsWith('bearer ')).toBe(true)
		expect(verifyJwt(authorization.slice(7), keys.publicKey)).toEqual({
			claims: {
				iat: 1_767_225_600,
				iss: 'DEF123GHIJ',
			},
			header: {
				alg: 'ES256',
				kid: 'ABC123DEFG',
			},
			valid: true,
		})
	})

	it('reuses the token for 50 minutes, then signs a new one', async () => {
		let now = 1_767_225_600_000
		const server = await apns(() => ({
			status: 200,
		}))
		const apnsSender = sender(server.origin, () => now)

		await apnsSender.send(message())
		now += APNS_TOKEN_LIFETIME_MILLISECONDS - 1
		await apnsSender.send(message())
		now += 1
		await apnsSender.send(message())
		apnsSender.close()

		const tokens = server.received.map((request) =>
			String(request.headers.authorization),
		)

		expect(tokens[0]).toBe(tokens[1])
		expect(tokens[2]).not.toBe(tokens[1])
	})

	it('answers invalid_token on 410, BadDeviceToken and Unregistered', async () => {
		const answers: Answer[] = [
			{
				body: JSON.stringify({
					reason: 'Unregistered',
					timestamp: 1,
				}),
				status: 410,
			},
			{
				body: JSON.stringify({
					reason: 'BadDeviceToken',
				}),
				status: 400,
			},
			{
				status: 410,
			},
		]
		const server = await apns(() => answers.shift() as Answer)
		const apnsSender = sender(server.origin)

		expect(await apnsSender.send(message())).toEqual({
			outcome: 'invalid_token',
			reason: 'Unregistered',
		})
		expect(await apnsSender.send(message())).toEqual({
			outcome: 'invalid_token',
			reason: 'BadDeviceToken',
		})
		expect(await apnsSender.send(message())).toEqual({
			outcome: 'invalid_token',
			reason: 'http_410',
		})
		apnsSender.close()
	})

	it('throws a transient refusal named by its reason, and signs again after ExpiredProviderToken', async () => {
		const answers: Answer[] = [
			{
				body: JSON.stringify({
					reason: 'ServiceUnavailable',
				}),
				status: 503,
			},
			{
				body: JSON.stringify({
					reason: 'ExpiredProviderToken',
				}),
				status: 403,
			},
			{
				status: 200,
			},
		]
		let now = 1_767_225_600_000
		const server = await apns(() => answers.shift() as Answer)
		const apnsSender = sender(server.origin, () => now)

		await expect(apnsSender.send(message())).rejects.toMatchObject({
			name: 'ServiceUnavailable',
			provider: 'apns',
			status: 503,
		})
		await expect(apnsSender.send(message())).rejects.toBeInstanceOf(
			PushProviderError,
		)
		now += 1000
		await apnsSender.send(message())
		apnsSender.close()

		expect(server.received[2]?.headers.authorization).not.toBe(
			server.received[1]?.headers.authorization,
		)
	})

	it('throws timeout when APNs does not answer, and unreachable when nothing listens', async () => {
		const server = await apns(() => 'hang')
		const apnsSender = sender(server.origin)

		await expect(apnsSender.send(message())).rejects.toMatchObject({
			name: 'timeout',
		})
		apnsSender.close()

		const nowhere = sender('http://127.0.0.1:1')

		await expect(nowhere.send(message())).rejects.toMatchObject({
			name: 'unreachable',
		})
		nowhere.close()
	})

	it('names the app of each device in the topic, and fails one without a bundle id', async () => {
		const server = await apns(() => ({
			status: 200,
		}))
		const apnsSender = sender(server.origin)
		const device = message().device

		await apnsSender.send({
			...message(),
			device: {
				...device,
				audience: 'management',
			},
		})
		await expect(
			apnsSender.send({
				...message(),
				device: {
					...device,
					audience: 'toString',
				},
			}),
		).rejects.toMatchObject({
			name: 'not_configured',
			provider: 'apns',
		})
		apnsSender.close()

		expect(server.received.map(({ headers }) => headers['apns-topic'])).toEqual(
			[
				'com.acme.management',
			],
		)
	})

	it('refuses missing keys and an unknown environment at construction, never echoing the key', () => {
		expect(
			() =>
				new ApnsPushSender({
					bundleIds: {},
					keyId: 'K',
					privateKey: privatePem,
					teamId: 'T',
				}),
		).toThrow('[push] APNs needs bundleIds, one per app')
		expect(
			() =>
				new ApnsPushSender({
					bundleIds: {
						member: 'b',
					},
					environment: 'staging' as never,
					keyId: 'K',
					privateKey: privatePem,
					teamId: 'T',
				}),
		).toThrow(/neither production nor sandbox/)
		expect(
			() =>
				new ApnsPushSender({
					bundleIds: {
						member: 'b',
					},
					keyId: 'K',
					privateKey: 'not-a-key-SECRET',
					teamId: 'T',
				}),
		).toThrow('[push] APNS_PRIVATE_KEY is no PEM private key')
		expect(
			new ApnsPushSender({
				bundleIds: {
					member: 'b',
				},
				environment: 'sandbox',
				keyId: 'K',
				privateKey: privatePem,
				teamId: 'T',
			}).name,
		).toBe('apns')
	})
})
