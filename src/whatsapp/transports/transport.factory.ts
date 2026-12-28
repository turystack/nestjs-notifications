import type { HttpClient } from '@turystack/nestjs-http'

import { KapsoWhatsAppTransport } from '@/whatsapp/transports/kapso.transport.js'
import { MemoryWhatsAppTransport } from '@/whatsapp/transports/memory.transport.js'
import { MetaWhatsAppTransport } from '@/whatsapp/transports/meta.transport.js'
import type { WhatsAppTransport } from '@/whatsapp/transports/transport.interface.js'
import type {
	WhatsAppChannelOptions,
	WhatsAppDelivery,
} from '@/whatsapp/whatsapp.types.js'

/**
 * How many messages the local inbox of `forRoot` holds — a long local
 * process must not grow without bound. A reader that needs every message
 * `subscribe`s to `WhatsAppOutbox`.
 */
export const WHATSAPP_LOCAL_INBOX_LIMIT = 1000

const DELIVERIES: readonly WhatsAppDelivery[] = [
	'kapso',
	'local',
	'meta',
]

/** The WhatsApp transport the module runs on. */
export type ModuleWhatsAppTransport = {
	delivery: WhatsAppDelivery
	/** `local`: the message is kept in the local inbox, never sent. */
	isInMemory: boolean
	transport: WhatsAppTransport
}

/**
 * The transport of the `whatsapp` channel, picked by `delivery`
 * (`WHATSAPP_DELIVERY`):
 *
 * - `local`, or unset — a bounded {@link MemoryWhatsAppTransport}: Meta is
 *   never called, whatever else is set;
 * - `meta` — {@link MetaWhatsAppTransport}, which needs `phoneNumberId` and
 *   `accessToken` at boot;
 * - `kapso` — {@link KapsoWhatsAppTransport}, which needs `phoneNumberId` and
 *   `kapsoApiKey` at boot.
 *
 * A `transport` passed in wins over them all — the testing helper's.
 *
 * With `meta` or `kapso`, `http` is the `@turystack/nestjs-http` client the transport
 * posts through (`NotificationsModule.forRoot` registers `whatsapp_meta` and
 * `whatsapp_kapso`):
 * retry, timeout, circuit breaker, log line and metric. A `fetch` in the
 * options — a test's replacement — keeps the plain `fetch` path instead.
 *
 * @throws {Error} on an unknown `delivery`, or on `meta` or `kapso` without
 * the phone number id and the credential.
 */
export function createWhatsAppTransport(
	options: WhatsAppChannelOptions | undefined,
	http?: HttpClient,
): ModuleWhatsAppTransport {
	const delivery = options?.delivery ?? 'local'
	const knownDelivery = DELIVERIES.includes(delivery)

	if (!knownDelivery) {
		throw new Error(
			`[NotificationsModule] whatsapp.delivery (WHATSAPP_DELIVERY) is local, kapso or meta — got ${String(delivery)}`,
		)
	}

	if (options?.transport) {
		const isInMemory = options.transport instanceof MemoryWhatsAppTransport

		// What the transport does is the delivery: one that sends is never local.
		return {
			delivery: isInMemory
				? 'local'
				: options.transport instanceof KapsoWhatsAppTransport
					? 'kapso'
					: 'meta',
			isInMemory,
			transport: options.transport,
		}
	}

	const cloudApi = {
		...(options?.fetch && {
			fetch: options.fetch,
		}),
		...(options?.graphApiVersion && {
			graphApiVersion: options.graphApiVersion,
		}),
		...(http &&
			!options?.fetch && {
				http,
			}),
		phoneNumberId: options?.phoneNumberId ?? '',
	}

	if (delivery === 'meta') {
		return {
			delivery,
			isInMemory: false,
			transport: new MetaWhatsAppTransport({
				...cloudApi,
				accessToken: options?.accessToken ?? '',
			}),
		}
	}

	if (delivery === 'kapso') {
		return {
			delivery,
			isInMemory: false,
			transport: new KapsoWhatsAppTransport({
				...cloudApi,
				apiKey: options?.kapsoApiKey ?? '',
			}),
		}
	}

	return {
		delivery,
		isInMemory: true,
		transport: new MemoryWhatsAppTransport({
			limit: WHATSAPP_LOCAL_INBOX_LIMIT,
		}),
	}
}
