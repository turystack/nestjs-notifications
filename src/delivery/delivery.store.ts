import type { DeliveryChannel } from '@/notifications.constants.js'

/**
 * Where a delivery stands: `sending` while a worker holds it (until its
 * lease runs out), `sent` for good, `failed` until a retry claims it again.
 */
export type NotificationDeliveryStatus = 'failed' | 'sending' | 'sent'

/** One message of one channel to one recipient. */
export type NotificationDelivery = {
	/** How many times a worker claimed it. */
	attempts: number
	channel: DeliveryChannel
	created_at: Date
	delivery_id: string
	/** The fixed code of the last failure (`notifications.transport_failed`, `invalid_token`). */
	error_code: string | null
	/**
	 * `<channel>:<topic>:<recipient>:<identifier>` — unique: the delivery
	 * goes once per key.
	 */
	key: string
	/** Until when the worker that claimed it holds it. */
	lease_expires_at: Date | null
	/** The provider's id: SES `MessageId`, Meta's `wamid.…`, APNs `apns-id`. */
	provider_message_id: string | null
	/**
	 * Who it went to: the user id, the push device id, or — for a contact
	 * without an account — the address or the number.
	 */
	recipient: string
	sent_at: Date | null
	status: NotificationDeliveryStatus
	topic: string
	updated_at: Date
	/** The person, when the recipient has an account. */
	user_id: string | null
	workspace_id: string | null
}

/** What the worker claims a delivery with — created on the first claim. */
export type NotificationDeliveryClaimInput = {
	channel: DeliveryChannel
	key: string
	/** How long the claim holds before another worker may take it over. */
	lease_milliseconds: number
	/** The instant of the claim. */
	now: Date
	recipient: string
	topic: string
	user_id: string | null
	workspace_id: string | null
}

/**
 * What a claim found: `claimed` — this worker sends it now (a new one, a
 * failed one, or one whose holder's lease ran out); `sent` — already
 * delivered, skip it; `busy` — another worker holds it right now.
 */
export type NotificationDeliveryClaim = {
	delivery: NotificationDelivery
	outcome: 'busy' | 'claimed' | 'sent'
}

/**
 * The record of every delivery: what makes an e-mail, a WhatsApp message
 * or a push go once per key across redeliveries and instances, and what an
 * operator reads when one failed. Implemented in memory here and by the
 * `/postgresql` tables (a claim is one conditional `UPDATE … RETURNING`);
 * provided under `NOTIFICATION_DELIVERY_STORE`.
 */
export interface NotificationDeliveryStore {
	/**
	 * Takes the delivery of `key` for this worker, creating it on the first
	 * claim, atomically: two workers never both get `claimed` within a lease.
	 */
	claim(
		input: NotificationDeliveryClaimInput,
	): Promise<NotificationDeliveryClaim>
	/** The delivery went: `sent` for good, whoever holds the claim by now. */
	markSent(input: {
		at: Date
		key: string
		provider_message_id: string | null
	}): Promise<void>
	/**
	 * The delivery failed: `failed`, claimable again by a retry. Only for the
	 * claim it was sent under: a worker that outlived its lease does not undo
	 * what the one that took over did.
	 */
	markFailed(input: {
		at: Date
		/** The `attempts` of the claim that failed. */
		attempts: number
		error_code: string
		key: string
	}): Promise<void>
}
