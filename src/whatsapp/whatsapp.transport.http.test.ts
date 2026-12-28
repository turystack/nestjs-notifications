import { Global, Injectable, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
	getHttpClientToken,
	HttpCircuitOpenError,
	type HttpClientOptions,
	HttpTimeoutError,
	HttpUnreachableError,
} from '@turystack/nestjs-http'
import {
	createHttpTestingModule,
	type HttpTestingModule,
} from '@turystack/nestjs-http/testing'
import type { I18nTranslator } from '@turystack/nestjs-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { NotificationTransportError } from '@/notifications.errors.js'
import { NotificationsModule } from '@/notifications.module.js'
import type { NotificationI18n } from '@/notifications.types.js'
import {
	codeWhatsApp,
	FixtureRecipients,
	fixtureTopics,
} from '@/templates.fixture.js'

import { ChannelService } from '@/channel/channel.service.js'
import {
	MetaCloudApiError,
	MetaWhatsAppTransport,
	toMetaTemplateMessage,
	WHATSAPP_HTTP_CLIENT,
	WHATSAPP_HTTP_CLIENT_OPTIONS,
} from '@/whatsapp/transports/meta.transport.js'
import { createWhatsAppTransport } from '@/whatsapp/transports/transport.factory.js'
import {
	defineWhatsApp,
	defineWhatsAppAuthentication,
	WHATSAPP_AUTHENTICATION_TIMEOUT_MILLISECONDS,
} from '@/whatsapp/whatsapp.define.js'
import {
	WHATSAPP_GRAPH_API_VERSION,
	type WhatsAppMessage,
} from '@/whatsapp/whatsapp.types.js'

const PATH = `/${WHATSAPP_GRAPH_API_VERSION}/106540352242922/messages`

const message: WhatsAppMessage = {
	components: [
		{
			parameters: [
				{
					text: '482913',
					type: 'text',
				},
			],
			type: 'body',
		},
	],
	language: 'pt_BR',
	locale: 'pt-br',
	metadata: {
		'test-run': 'run-1',
	},
	name: 'sign_in_code',
	template: 'iam.code',
	to: '5511987654321',
}

const sent = {
	messages: [
		{
			id: 'wamid.HBgL',
		},
	],
}

const json = {
	headers: {
		'content-type': 'application/json',
	},
}

let http: HttpTestingModule | undefined

/** The module's own client options over an undici `MockAgent`, real network off. */
function mockedClient(options: Partial<HttpClientOptions> = {}) {
	http = createHttpTestingModule({
		[WHATSAPP_HTTP_CLIENT]: {
			...WHATSAPP_HTTP_CLIENT_OPTIONS,
			...options,
		},
	})

	return {
		client: http.client(WHATSAPP_HTTP_CLIENT),
		meta: http.mock(WHATSAPP_HTTP_CLIENT),
	}
}

function transportOn(
	client: ReturnType<typeof mockedClient>['client'],
	timeoutMilliseconds?: number,
) {
	return new MetaWhatsAppTransport({
		accessToken: ' token-1 ',
		http: client,
		phoneNumberId: '106540352242922',
		retryDelayMilliseconds: 1,
		...(timeoutMilliseconds !== undefined && {
			timeoutMilliseconds,
		}),
	})
}

afterEach(async () => {
	await http?.close()
	http = undefined
})

describe('WHATSAPP_HTTP_CLIENT_OPTIONS', () => {
	it('never retries on its own — Meta takes no idempotency key, the transport decides', () => {
		expect(WHATSAPP_HTTP_CLIENT).toBe('whatsapp_meta')
		expect(WHATSAPP_HTTP_CLIENT_OPTIONS).toEqual({
			baseUrl: 'https://graph.facebook.com',
			retry: false,
			timeout: 10_000,
		})
	})
})

describe('MetaWhatsAppTransport through @turystack/nestjs-http', () => {
	it('posts the template message with the bearer token and answers the wamid', async () => {
		const { client, meta } = mockedClient()
		let received:
			| {
					body: unknown
					headers: Record<string, string>
			  }
			| undefined

		meta.post(PATH).reply((options) => {
			received = {
				body: JSON.parse(String(options.body)),
				headers: options.headers as Record<string, string>,
			}

			return {
				data: sent,
				responseOptions: json,
				statusCode: 200,
			}
		})

		await expect(transportOn(client).send(message)).resolves.toEqual({
			messageId: 'wamid.HBgL',
		})
		expect(received?.body).toEqual(toMetaTemplateMessage(message))
		expect(received?.headers.authorization).toBe('Bearer token-1')
		expect(received?.headers['content-type']).toBe('application/json')
		expect(JSON.stringify(received?.body)).not.toContain('run-1')
	})

	it("fails with Meta's error code on a 4xx, at once — never retried, never its message", async () => {
		const { client, meta } = mockedClient()

		// Once: a retry would find no interceptor and fail on the closed network.
		meta
			.post(PATH)
			.reply(
				400,
				{
					error: {
						code: 131026,
						message: 'Parameter value 482913 is not valid',
					},
				},
				json,
			)
			.times(1)

		const error = await transportOn(client)
			.send(message)
			.catch((caught: unknown) => caught)

		expect(error).toBeInstanceOf(MetaCloudApiError)
		expect(error).toMatchObject({
			code: '131026',
			status: 400,
		})
		expect((error as Error).message).not.toContain('482913')
		expect(client.circuitState()).toBe('closed')
	})

	it('names the status when a 4xx body has no error code', async () => {
		const { client, meta } = mockedClient()

		meta.post(PATH).reply(404, 'not found')

		await expect(transportOn(client).send(message)).rejects.toMatchObject({
			code: 'http_404',
			status: 404,
		})
	})

	it('retries, by default, only what Meta never took: a 429, a rate-limit code, a connection that never opened', async () => {
		const { client, meta } = mockedClient()

		meta
			.post(PATH)
			.reply(
				429,
				{
					error: {
						code: 130429,
					},
				},
				json,
			)
			.times(1)
		meta
			.post(PATH)
			.reply(
				400,
				{
					error: {
						code: 131056,
					},
				},
				json,
			)
			.times(1)
		meta
			.post(PATH)
			.replyWithError(
				Object.assign(new Error('connect refused'), {
					code: 'ECONNREFUSED',
				}),
			)
			.times(1)
		meta.post(PATH).reply(200, sent, json).times(1)

		await expect(
			transportOn(client).send(message, {
				attempts: 4,
			}),
		).resolves.toEqual({
			messageId: 'wamid.HBgL',
		})
	})

	it('fails at once, by default, on what Meta may have taken: a 5xx, a timeout, a reset connection', async () => {
		const { client, meta } = mockedClient()

		// One interceptor each: a retry would find none and fail differently.
		meta.post(PATH).reply(503, 'unavailable').times(1)
		await expect(transportOn(client).send(message)).rejects.toMatchObject({
			code: 'http_503',
		})

		meta.post(PATH).reply(200, sent, json).delay(200).times(1)
		await expect(
			transportOn(client).send(message, {
				timeoutMilliseconds: 20,
			}),
		).rejects.toBeInstanceOf(HttpTimeoutError)

		meta
			.post(PATH)
			.replyWithError(
				Object.assign(new Error('socket hang up'), {
					code: 'ECONNRESET',
				}),
			)
			.times(1)

		const reset = await transportOn(client)
			.send(message)
			.catch((caught: unknown) => caught)

		expect(reset).toBeInstanceOf(HttpUnreachableError)
		expect(reset).toMatchObject({
			cause: 'ECONNRESET',
		})
	})

	it('leaves a Retry-After past 5 s to the queue', async () => {
		const { client, meta } = mockedClient()

		meta
			.post(PATH)
			.reply(
				429,
				{
					error: {
						code: 130429,
					},
				},
				{
					headers: {
						'content-type': 'application/json',
						'retry-after': '60',
					},
				},
			)
			.times(1)

		await expect(transportOn(client).send(message)).rejects.toMatchObject({
			code: '130429',
			status: 429,
		})
	})

	it("retries a 5xx and a timeout too when the template says 'unsafe'", async () => {
		const { client, meta } = mockedClient()

		meta.post(PATH).reply(502, 'bad gateway').times(1)
		meta.post(PATH).reply(200, sent, json).delay(200).times(1)
		meta.post(PATH).reply(200, sent, json).times(1)

		await expect(
			transportOn(client).send(message, {
				retry: 'unsafe',
				timeoutMilliseconds: 50,
			}),
		).resolves.toEqual({
			messageId: 'wamid.HBgL',
		})

		meta.post(PATH).reply(500, 'boom').times(2)

		await expect(
			transportOn(client).send(message, {
				attempts: 2,
				retry: 'unsafe',
			}),
		).rejects.toMatchObject({
			code: 'http_500',
		})
	})

	it('takes the per-attempt budget from the template, over the transport', async () => {
		const { client, meta } = mockedClient()

		meta.post(PATH).reply(200, sent, json).delay(200)

		const error = await transportOn(client, 10_000)
			.send(message, {
				timeoutMilliseconds: 20,
			})
			.catch((caught: unknown) => caught)

		expect(error).toBeInstanceOf(HttpTimeoutError)
		expect(error).toMatchObject({
			timeoutMilliseconds: 20,
		})
	})

	it('stops calling Meta once the circuit opens', async () => {
		const { client, meta } = mockedClient({
			circuitBreaker: {
				failureThreshold: 1,
				resetTimeout: 60_000,
			},
			retry: false,
		})

		meta.post(PATH).reply(500, 'boom').times(1)

		await expect(transportOn(client).send(message)).rejects.toMatchObject({
			code: 'http_500',
		})
		expect(client.circuitState()).toBe('open')
		// Nothing left to intercept: an open circuit never sends.
		await expect(transportOn(client).send(message)).rejects.toBeInstanceOf(
			HttpCircuitOpenError,
		)
	})
})

describe('createWhatsAppTransport with the http client', () => {
	it('hands the client to the Cloud API transport', async () => {
		const { client, meta } = mockedClient()

		meta.post(PATH).reply(200, sent, json)

		const created = createWhatsAppTransport(
			{
				accessToken: 'token-1',
				delivery: 'meta',
				phoneNumberId: '106540352242922',
			},
			client,
		)

		await expect(created.transport.send(message)).resolves.toEqual({
			messageId: 'wamid.HBgL',
		})
	})

	it("keeps a test's fetch, which wins over the client", async () => {
		const { client } = mockedClient()
		const fetch = vi.fn(
			async () =>
				new Response(JSON.stringify(sent), {
					status: 200,
				}),
		)
		const created = createWhatsAppTransport(
			{
				accessToken: 'token-1',
				delivery: 'meta',
				fetch,
				phoneNumberId: '106540352242922',
			},
			client,
		)

		await expect(created.transport.send(message)).resolves.toEqual({
			messageId: 'wamid.HBgL',
		})
		expect(fetch).toHaveBeenCalledOnce()
	})
})

describe('the delivery policy of a template', () => {
	it('gives an authentication template a 5 s budget and safe retries, overridable', () => {
		expect(codeWhatsApp.delivery).toEqual({
			timeoutMilliseconds: WHATSAPP_AUTHENTICATION_TIMEOUT_MILLISECONDS,
		})
		expect(WHATSAPP_AUTHENTICATION_TIMEOUT_MILLISECONDS).toBe(5_000)
		expect(
			defineWhatsAppAuthentication({
				code: (properties: { code: string }) => properties.code,
				delivery: {
					retry: 'unsafe',
				},
				id: 'iam.unsafe_code',
			}).delivery,
		).toEqual({
			retry: 'unsafe',
			timeoutMilliseconds: 5_000,
		})
		expect(
			defineWhatsApp({
				components: () => [],
				id: 'orders.shipped',
			}).delivery,
		).toBeUndefined()
	})
})

/** WhatsApp never translates; the locale only picks the language. */
@Injectable()
class PortugueseI18n implements NotificationI18n {
	resolve(): string {
		return 'pt-br'
	}

	async get(): Promise<I18nTranslator> {
		throw new Error('WhatsApp never translates')
	}
}

@Global()
@Module({
	exports: [
		PortugueseI18n,
	],
	providers: [
		PortugueseI18n,
	],
})
class PortugueseI18nModule {}

describe('NotificationsModule.forRoot with WHATSAPP_DELIVERY=meta', () => {
	async function bootMeta(
		client: ReturnType<typeof mockedClient>['client'],
		template: typeof codeWhatsApp = codeWhatsApp,
	) {
		// biome-ignore lint/correctness/useHookAtTopLevel: Nest's override builder (`useValue`), not a React hook.
		const app = await Test.createTestingModule({
			imports: [
				PortugueseI18nModule,
				NotificationsModule.forRoot({
					i18n: PortugueseI18n,
					recipients: FixtureRecipients,
					topics: fixtureTopics([
						template,
					]),
					whatsapp: {
						accessToken: 'token-1',
						delivery: 'meta',
						phoneNumberId: '106540352242922',
						templates: {
							[template.id]: {
								languages: 'pt_BR',
								name: 'sign_in_code',
							},
						},
					},
				}),
			],
		})
			.overrideProvider(getHttpClientToken(WHATSAPP_HTTP_CLIENT))
			.useValue(client)
			.compile()

		await app.init()

		return app
	}

	it('sends through the whatsapp_meta client it registers', async () => {
		const { client, meta } = mockedClient()

		meta.post(PATH).reply(200, sent, json)

		const app = await bootMeta(client)

		await expect(
			app.get(ChannelService).send(
				codeWhatsApp,
				{
					code: '482913',
				},
				{
					identifier: 'otp-1',
					locale: 'pt-BR',
					to: '+55 11 98765-4321',
				},
			),
		).resolves.toMatchObject({
			channel: 'whatsapp',
			messageId: 'wamid.HBgL',
		})

		await app.close()
	})

	it("wraps a timeout as notifications.transport_failed with the client's code, on the template's budget", async () => {
		const { client, meta } = mockedClient()
		const fastCode = defineWhatsAppAuthentication({
			code: (properties: { code: string }) => properties.code,
			delivery: {
				timeoutMilliseconds: 20,
			},
			id: 'iam.fast_code',
		})

		meta.post(PATH).reply(200, sent, json).delay(200)

		const app = await bootMeta(client, fastCode)
		const error = await app
			.get(ChannelService)
			.send(
				fastCode,
				{
					code: '482913',
				},
				{
					identifier: 'otp-1',
					locale: 'pt-BR',
					to: '5511987654321',
				},
			)
			.catch((caught: unknown) => caught)

		expect(error).toBeInstanceOf(NotificationTransportError)
		expect(error).toMatchObject({
			cause: 'http.timeout',
			transport: 'meta',
		})

		await app.close()
	})

	it('boots a local app with the client registered and never calls it', async () => {
		const app = await Test.createTestingModule({
			imports: [
				NotificationsModule.forRoot({
					recipients: FixtureRecipients,
					topics: fixtureTopics([
						codeWhatsApp,
					]),
				}),
			],
		}).compile()

		await app.init()

		expect(app.get(getHttpClientToken(WHATSAPP_HTTP_CLIENT))).toBeDefined()

		await app.close()
	})
})
