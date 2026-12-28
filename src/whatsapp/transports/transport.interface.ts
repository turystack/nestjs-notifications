import type {
	WhatsAppDeliveryPolicy,
	WhatsAppMessage,
} from '@/whatsapp/whatsapp.types.js'

/** What a WhatsApp transport reports back. */
export type WhatsAppTransportResult = {
	/** The provider's id — Meta's `wamid.…`, or `memory-<n>` in the local inbox. */
	messageId?: string
}

/**
 * Delivers one WhatsApp message. A failure throws; the service wraps it as
 * `notifications.transport_failed`, keeping only the provider's code.
 */
export interface WhatsAppTransport {
	/** `'meta'`, `'memory'` — logged with every message. */
	readonly name: string
	/** `policy`: the template's — how a transport that calls Meta may retry. */
	send(
		message: WhatsAppMessage,
		policy?: WhatsAppDeliveryPolicy,
	): Promise<WhatsAppTransportResult>
	close?(): Promise<void> | void
}
