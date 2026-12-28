/**
 * An e-mail to deliver: the template id, its properties and the addressing —
 * never rendered HTML. What the worker builds for each e-mail delivery of a
 * notification; the keys are snake_case (`reply_to`), like every key the
 * lib stores.
 */
export type EmailRequest = {
	bcc?: string[]
	cc?: string[]
	channel: 'email'
	from?: string
	headers?: Record<string, string>
	/** The delivery's key (`email:<topic>:<recipient>:<identifier>`). */
	identifier: string
	locale: string
	properties: Record<string, unknown>
	reply_to?: string[]
	template: string
	to: string[]
}

/**
 * A WhatsApp message to deliver: the template id, its properties, the
 * recipient's number (digits) and the metadata of the `WHATSAPP_METADATA`
 * contributor — never Meta's payload, built when it is sent.
 */
export type WhatsAppRequest = {
	channel: 'whatsapp'
	/** The delivery's key (`whatsapp:<topic>:<recipient>:<identifier>`). */
	identifier: string
	locale: string
	metadata?: Record<string, string>
	properties: Record<string, unknown>
	template: string
	/** Digits only: `'5511987654321'`. */
	to: string
}

/**
 * One message for the channel deliverer, told apart by `channel` — the
 * internal request that replaced the per-channel event of
 * `nestjs-messaging`. Never on the bus: the notification travels as
 * `NotificationRequested`, and the worker builds and sends each delivery
 * in turn.
 */
export type ChannelRequest = EmailRequest | WhatsAppRequest
