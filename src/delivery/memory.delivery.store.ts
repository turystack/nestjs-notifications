import type {
	NotificationDelivery,
	NotificationDeliveryClaim,
	NotificationDeliveryClaimInput,
	NotificationDeliveryStore,
} from '@/delivery/delivery.store.js'

/**
 * The deliveries in this process' memory: the default of an app without the
 * `/postgresql` tables — it catches a record redelivered to the same warm
 * process, not one another instance receives — and the record `/testing`
 * reads.
 */
export class MemoryNotificationDeliveryStore
	implements NotificationDeliveryStore
{
	/** Every delivery, in the order of its first claim. */
	readonly deliveries: NotificationDelivery[] = []
	private readonly _byKey = new Map<string, NotificationDelivery>()
	private _created = 0

	async claim(
		input: NotificationDeliveryClaimInput,
	): Promise<NotificationDeliveryClaim> {
		const leaseExpiresAt = new Date(
			input.now.getTime() + Math.max(0, input.lease_milliseconds),
		)
		const existing = this._byKey.get(input.key)

		if (!existing) {
			this._created += 1

			const delivery: NotificationDelivery = {
				attempts: 1,
				channel: input.channel,
				created_at: input.now,
				delivery_id: `delivery-${this._created}`,
				error_code: null,
				key: input.key,
				lease_expires_at: leaseExpiresAt,
				provider_message_id: null,
				recipient: input.recipient,
				sent_at: null,
				status: 'sending',
				topic: input.topic,
				updated_at: input.now,
				user_id: input.user_id,
				workspace_id: input.workspace_id,
			}

			this.deliveries.push(delivery)
			this._byKey.set(input.key, delivery)

			return {
				delivery: {
					...delivery,
				},
				outcome: 'claimed',
			}
		}

		if (existing.status === 'sent') {
			return {
				delivery: {
					...existing,
				},
				outcome: 'sent',
			}
		}

		const heldElsewhere =
			existing.status === 'sending' &&
			existing.lease_expires_at !== null &&
			existing.lease_expires_at.getTime() > input.now.getTime()

		if (heldElsewhere) {
			return {
				delivery: {
					...existing,
				},
				outcome: 'busy',
			}
		}

		existing.attempts += 1
		existing.lease_expires_at = leaseExpiresAt
		existing.status = 'sending'
		existing.updated_at = input.now

		return {
			delivery: {
				...existing,
			},
			outcome: 'claimed',
		}
	}

	async markSent(input: {
		at: Date
		key: string
		provider_message_id: string | null
	}): Promise<void> {
		const delivery = this._byKey.get(input.key)

		if (!delivery) {
			return
		}

		delivery.error_code = null
		delivery.lease_expires_at = null
		delivery.provider_message_id = input.provider_message_id
		delivery.sent_at = input.at
		delivery.status = 'sent'
		delivery.updated_at = input.at
	}

	async markFailed(input: {
		at: Date
		attempts: number
		error_code: string
		key: string
	}): Promise<void> {
		const delivery = this._byKey.get(input.key)

		const isHeld =
			delivery?.status === 'sending' && delivery.attempts === input.attempts

		if (!isHeld) {
			return
		}

		delivery.error_code = input.error_code
		delivery.lease_expires_at = null
		delivery.status = 'failed'
		delivery.updated_at = input.at
	}

	/** Forgets every delivery. */
	clear(): void {
		this.deliveries.length = 0
		this._byKey.clear()
	}
}
