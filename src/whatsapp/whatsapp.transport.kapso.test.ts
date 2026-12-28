import {
	createHttpTestingModule,
	type HttpTestingModule,
} from '@turystack/nestjs-http/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
	KapsoWhatsAppTransport,
	WHATSAPP_KAPSO_HTTP_CLIENT,
	WHATSAPP_KAPSO_HTTP_CLIENT_OPTIONS,
} from '@/whatsapp/transports/kapso.transport.js'
import {
	MetaCloudApiError,
	toMetaTemplateMessage,
} from '@/whatsapp/transports/meta.transport.js'
import { createWhatsAppTransport } from '@/whatsapp/transports/transport.factory.js'
import type { WhatsAppMessage } from '@/whatsapp/whatsapp.types.js'

const PATH = '/meta/whatsapp/v24.0/106540352242922/messages'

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
	metadata: {},
	name: 'sign_in_code',
	template: 'iam.code',
	to: '5511987654321',
}

const json = {
	headers: {
		'content-type': 'application/json',
	},
}

let http: HttpTestingModule | undefined

function kapsoClient() {
	http = createHttpTestingModule({
		[WHATSAPP_KAPSO_HTTP_CLIENT]: WHATSAPP_KAPSO_HTTP_CLIENT_OPTIONS,
	})

	return {
		client: http.client(WHATSAPP_KAPSO_HTTP_CLIENT),
		kapso: http.mock(WHATSAPP_KAPSO_HTTP_CLIENT),
	}
}

afterEach(async () => {
	await http?.close()
	http = undefined
})

describe('KapsoWhatsAppTransport', () => {
	it("posts the Cloud API body to Kapso's host with its key, never a bearer token", async () => {
		const fetch = vi.fn(
			async (_url: unknown, _init?: RequestInit) =>
				new Response(
					JSON.stringify({
						messages: [
							{
								id: 'wamid.HBgL',
							},
						],
					}),
				),
		)
		const transport = new KapsoWhatsAppTransport({
			apiKey: ' key-1 ',
			fetch: fetch as unknown as typeof globalThis.fetch,
			phoneNumberId: '106540352242922',
		})

		await expect(transport.send(message)).resolves.toEqual({
			messageId: 'wamid.HBgL',
		})

		const [url, init] = fetch.mock.calls[0] ?? []
		const headers = new Headers(init?.headers)

		expect(url).toBe(`https://api.kapso.ai${PATH}`)
		expect(headers.get('x-api-key')).toBe('key-1')
		expect(headers.get('authorization')).toBeNull()
		expect(JSON.parse(String(init?.body))).toEqual(
			toMetaTemplateMessage(message),
		)
		expect(transport.name).toBe('kapso')
	})

	it('sends through its own client, and reads a refusal as Meta names it', async () => {
		const { client, kapso } = kapsoClient()

		kapso.post(PATH).reply(
			400,
			{
				error: {
					code: 132001,
				},
			},
			json,
		)

		const { delivery, isInMemory, transport } = createWhatsAppTransport(
			{
				delivery: 'kapso',
				kapsoApiKey: 'key-1',
				phoneNumberId: '106540352242922',
			},
			client,
		)

		expect(delivery).toBe('kapso')
		expect(isInMemory).toBe(false)

		const error = await transport.send(message).catch((caught) => caught)

		expect(error).toBeInstanceOf(MetaCloudApiError)
		expect(error).toMatchObject({
			code: '132001',
		})
	})

	it('fails the boot without the key or the number, naming the variables', () => {
		expect(() =>
			createWhatsAppTransport({
				accessToken: 'token-of-meta',
				delivery: 'kapso',
				phoneNumberId: '1',
			}),
		).toThrow(/is kapso: .*WHATSAPP_PHONE_NUMBER_ID.*KAPSO_API_KEY/)
		expect(() =>
			createWhatsAppTransport({
				delivery: 'kapso',
				kapsoApiKey: 'key-1',
			}),
		).toThrow(/KAPSO_API_KEY/)
	})
})
