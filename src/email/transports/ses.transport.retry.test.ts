import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { EmailMessage } from '@/email/email.types.js'
import {
	SES_CLIENT_DEFAULTS,
	SesTransport,
} from '@/email/transports/ses.transport.js'

const message: EmailMessage = {
	bcc: [],
	cc: [],
	from: 'Acme <no-reply@acme.com>',
	headers: {},
	html: '<p>Olá</p>',
	locale: 'pt-BR',
	replyTo: [],
	subject: 'Convite para Acme',
	template: 'iam.invite',
	text: 'Olá',
	to: [
		'bia@acme.com',
	],
}

const credentials = {
	accessKeyId: 'AKIA',
	secretAccessKey: 'secret',
}

type BuiltClient = {
	config: {
		maxAttempts: () => Promise<number>
		requestHandler: {
			/** The `NodeHttpHandler`'s options, resolved from the plain object. */
			configProvider: Promise<Record<string, unknown>>
		}
		retryMode: string
	}
}

function clientOf(transport: SesTransport): BuiltClient {
	return (
		transport as unknown as {
			_sesClient: BuiltClient
		}
	)._sesClient
}

let server: Server | undefined

/**
 * A local SES on 127.0.0.1 answering each request with the next reply — the
 * client reaches it through `AWS_ENDPOINT_URL`, as it reaches an emulator.
 */
async function localSes(
	replies: ((respond: (status: number, body: unknown) => void) => void)[],
) {
	const received: number[] = []

	server = createServer((request, response) => {
		received.push(received.length + 1)
		request.resume()

		const reply = replies[Math.min(received.length, replies.length) - 1]

		reply?.((status, body) => {
			response.writeHead(status, {
				'content-type': 'application/json',
			})
			response.end(JSON.stringify(body))
		})
	})

	await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))

	const { port } = server.address() as AddressInfo

	vi.stubEnv('AWS_ENDPOINT_URL', `http://127.0.0.1:${port}`)

	return received
}

afterEach(async () => {
	vi.unstubAllEnvs()
	server?.closeAllConnections()
	await new Promise<void>((resolve) => {
		if (!server) {
			resolve()
			return
		}

		server.close(() => resolve())
	})
	server = undefined
})

describe('SES_CLIENT_DEFAULTS', () => {
	it("is the SDK's standard retry, 3 attempts, with a bound on every connection and request", () => {
		expect(SES_CLIENT_DEFAULTS).toEqual({
			connectionTimeoutMilliseconds: 5_000,
			maxAttempts: 3,
			requestTimeoutMilliseconds: 10_000,
			retryMode: 'standard',
		})
	})
})

describe('SesTransport · the client it builds', () => {
	it('retries and times out as SES_CLIENT_DEFAULTS says', async () => {
		const transport = await SesTransport.create({
			credentials,
			region: 'us-east-1',
		})
		const { config } = clientOf(transport)

		await expect(config.maxAttempts()).resolves.toBe(3)
		expect(config.retryMode).toBe('standard')
		await expect(config.requestHandler.configProvider).resolves.toMatchObject({
			connectionTimeout: 5_000,
			requestTimeout: 10_000,
			throwOnRequestTimeout: true,
		})

		transport.close()
	})

	it('takes the retry and the timeouts from the options', async () => {
		const transport = await SesTransport.create({
			connectionTimeoutMilliseconds: 1_000,
			credentials,
			maxAttempts: 5,
			region: 'us-east-1',
			requestTimeoutMilliseconds: 2_000,
			retryMode: 'adaptive',
		})
		const { config } = clientOf(transport)

		await expect(config.maxAttempts()).resolves.toBe(5)
		expect(config.retryMode).toBe('adaptive')
		await expect(config.requestHandler.configProvider).resolves.toMatchObject({
			connectionTimeout: 1_000,
			requestTimeout: 2_000,
		})

		transport.close()
	})

	it('sends a second time when SES answers a 5xx, and answers the id of the one that went through', async () => {
		const received = await localSes([
			(respond) =>
				respond(503, {
					message: 'Service unavailable',
				}),
			(respond) =>
				respond(200, {
					MessageId: 'ses-2',
				}),
		])
		const transport = await SesTransport.create({
			credentials,
			region: 'us-east-1',
		})

		await expect(transport.send(message)).resolves.toEqual({
			messageId: 'ses-2',
		})
		expect(received).toHaveLength(2)

		transport.close()
	})

	it('never retries a refusal: a MessageRejected fails at once', async () => {
		const received = await localSes([
			(respond) =>
				respond(400, {
					__type: 'MessageRejected',
					message: 'Email address is not verified.',
				}),
		])
		const transport = await SesTransport.create({
			credentials,
			region: 'us-east-1',
		})

		await expect(transport.send(message)).rejects.toMatchObject({
			name: 'MessageRejected',
		})
		expect(received).toHaveLength(1)

		transport.close()
	})

	it('fails an attempt that outlives its timeout, and gives up after maxAttempts', async () => {
		// Never answers: every attempt ends on the request timeout.
		const received = await localSes([
			() => undefined,
		])
		const transport = await SesTransport.create({
			credentials,
			maxAttempts: 2,
			region: 'us-east-1',
			requestTimeoutMilliseconds: 50,
		})

		await expect(transport.send(message)).rejects.toMatchObject({
			name: 'TimeoutError',
		})
		expect(received).toHaveLength(2)

		transport.close()
	})
})
