import type { HttpClientOptions } from '@turystack/nestjs-http'

import {
	type CloudApiGateway,
	MetaWhatsAppTransport,
	WHATSAPP_HTTP_CLIENT_OPTIONS,
} from '@/whatsapp/transports/meta.transport.js'
import type { KapsoWhatsAppOptions } from '@/whatsapp/whatsapp.types.js'

/** Where Kapso serves the Cloud API. */
export const KAPSO_API_ORIGIN = 'https://api.kapso.ai'

/** The Graph API version Kapso documents its proxy on. */
export const KAPSO_GRAPH_API_VERSION = 'v24.0'

/**
 * The name of the `@turystack/nestjs-http` client `NotificationsModule.forRoot`
 * registers for Kapso: its own circuit, apart from Meta's.
 */
export const WHATSAPP_KAPSO_HTTP_CLIENT = 'whatsapp_kapso'

/** The options of the {@link WHATSAPP_KAPSO_HTTP_CLIENT} client: Meta's, on Kapso's host. */
export const WHATSAPP_KAPSO_HTTP_CLIENT_OPTIONS: HttpClientOptions = {
	...WHATSAPP_HTTP_CLIENT_OPTIONS,
	baseUrl: KAPSO_API_ORIGIN,
}

const KAPSO_GATEWAY: CloudApiGateway = {
	credential: 'apiKey (KAPSO_API_KEY)',
	headers: (apiKey) => ({
		'x-api-key': apiKey,
	}),
	name: 'kapso',
	origin: KAPSO_API_ORIGIN,
	prefix: '/meta/whatsapp',
	version: KAPSO_GRAPH_API_VERSION,
}

/**
 * Sends template messages through Kapso — `WHATSAPP_DELIVERY=kapso`. Kapso
 * takes the Cloud API's own body and answers its own `wamid.…`, so this is the
 * {@link MetaWhatsAppTransport} on another host: `POST
 * https://api.kapso.ai/meta/whatsapp/<version>/<WHATSAPP_PHONE_NUMBER_ID>/messages`
 * with `X-API-Key: <KAPSO_API_KEY>`. The number and the templates are the ones
 * of the WhatsApp account connected to Kapso.
 */
export class KapsoWhatsAppTransport extends MetaWhatsAppTransport {
	constructor({ apiKey, ...options }: KapsoWhatsAppOptions) {
		super(
			{
				...options,
				accessToken: apiKey,
			},
			KAPSO_GATEWAY,
		)
	}
}
