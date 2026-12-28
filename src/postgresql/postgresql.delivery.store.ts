import { Injectable } from '@nestjs/common'
import { generateId, InjectRepository } from '@turystack/nestjs-database'

import type { DeliveryChannel } from '@/notifications.constants.js'

import type {
	NotificationDelivery,
	NotificationDeliveryClaim,
	NotificationDeliveryClaimInput,
	NotificationDeliveryStatus,
	NotificationDeliveryStore,
} from '@/delivery/delivery.store.js'
import {
	NOTIFICATION_DELIVERY_TABLE,
	NOTIFICATION_ID_PREFIXES,
} from '@/postgresql/notification.tables.js'
import {
	instantOf,
	type NotificationRepository,
	optionalInstantOf,
	textOf,
} from '@/postgresql/postgresql.repository.js'

/** A row of `notification_delivery`, as the port hands it out. */
function deliveryOf(row: unknown): NotificationDelivery {
	const value = row as Record<string, unknown>

	return {
		attempts: Number(value.attempts),
		channel: value.channel as DeliveryChannel,
		created_at: instantOf(value.created_at),
		delivery_id: String(value.notification_delivery_id),
		error_code: textOf(value.error_code),
		key: String(value.key),
		lease_expires_at: optionalInstantOf(value.lease_expires_at),
		provider_message_id: textOf(value.provider_message_id),
		recipient: String(value.recipient),
		sent_at: optionalInstantOf(value.sent_at),
		status: value.status as NotificationDeliveryStatus,
		topic: String(value.topic),
		updated_at: instantOf(value.updated_at),
		user_id: textOf(value.user_id),
		workspace_id: textOf(value.workspace_id),
	}
}

/**
 * The deliveries on the `notification_delivery` table: what makes each
 * e-mail, WhatsApp message and push go once across redeliveries and
 * instances.
 *
 * A claim is atomic without a lock held across the send:
 *
 * 1. the first claim inserts the row (`ON CONFLICT (key)` changing
 *    nothing) — the instance whose id came back created it and holds it;
 * 2. otherwise the row is read: `sent` is skipped; `sending` under a lease
 *    not yet run out is `busy`;
 * 3. a `failed` row or an expired lease is taken by one conditional
 *    `UPDATE … WHERE key AND status AND attempts` as read — of two
 *    workers, the one whose update matched holds it, the other reads it
 *    again and finds it `busy`.
 *
 * A failure is written under the same condition, so a worker whose lease ran
 * out never turns the next one's `sent` back into `failed`.
 */
@Injectable()
export class PostgresqlNotificationDeliveryStore
	implements NotificationDeliveryStore
{
	constructor(
		@InjectRepository(NOTIFICATION_DELIVERY_TABLE)
		private readonly notificationDeliveryRepository: NotificationRepository,
	) {}

	async claim(
		input: NotificationDeliveryClaimInput,
	): Promise<NotificationDeliveryClaim> {
		const leaseExpiresAt = new Date(
			input.now.getTime() + Math.max(0, input.lease_milliseconds),
		)
		const deliveryId = generateId(
			NOTIFICATION_ID_PREFIXES.notification_delivery,
		)
		const written = deliveryOf(
			await this.notificationDeliveryRepository.upsert({
				data: {
					attempts: 1,
					channel: input.channel,
					created_at: input.now,
					key: input.key,
					lease_expires_at: leaseExpiresAt,
					notification_delivery_id: deliveryId,
					recipient: input.recipient,
					status: 'sending',
					topic: input.topic,
					updated_at: input.now,
					user_id: input.user_id,
					workspace_id: input.workspace_id,
				},
				set: {
					key: input.key,
				},
				target: [
					'key',
				],
			}),
		)

		if (written.delivery_id === deliveryId) {
			return {
				delivery: written,
				outcome: 'claimed',
			}
		}

		return this._takeOver(written, input.now, leaseExpiresAt)
	}

	async markSent(input: {
		at: Date
		key: string
		provider_message_id: string | null
	}): Promise<void> {
		await this.notificationDeliveryRepository.updateMany({
			data: {
				error_code: null,
				lease_expires_at: null,
				provider_message_id: input.provider_message_id,
				sent_at: input.at,
				status: 'sent',
			},
			where: (fields, { eq }) => eq(fields.key, input.key),
		})
	}

	async markFailed(input: {
		at: Date
		attempts: number
		error_code: string
		key: string
	}): Promise<void> {
		await this.notificationDeliveryRepository.updateMany({
			data: {
				error_code: input.error_code,
				lease_expires_at: null,
				status: 'failed',
			},
			where: (fields, { and, eq }) =>
				and(
					eq(fields.key, input.key),
					eq(fields.status, 'sending'),
					eq(fields.attempts, input.attempts),
				),
		})
	}

	/** A delivery already there: skipped, busy, or taken over by one update. */
	private async _takeOver(
		existing: NotificationDelivery,
		now: Date,
		leaseExpiresAt: Date,
	): Promise<NotificationDeliveryClaim> {
		if (existing.status === 'sent') {
			return {
				delivery: existing,
				outcome: 'sent',
			}
		}

		const heldElsewhere =
			existing.status === 'sending' &&
			existing.lease_expires_at !== null &&
			existing.lease_expires_at.getTime() > now.getTime()

		if (heldElsewhere) {
			return {
				delivery: existing,
				outcome: 'busy',
			}
		}

		const [taken] = await this.notificationDeliveryRepository.updateMany({
			data: {
				attempts: existing.attempts + 1,
				lease_expires_at: leaseExpiresAt,
				status: 'sending',
			},
			where: (fields, { and, eq }) =>
				and(
					eq(fields.key, existing.key),
					eq(fields.status, existing.status),
					eq(fields.attempts, existing.attempts),
				),
		})

		if (taken) {
			return {
				delivery: deliveryOf(taken),
				outcome: 'claimed',
			}
		}

		// Another worker's update matched first: it holds the delivery now.
		const current = await this.notificationDeliveryRepository.findFirst({
			where: (fields, { eq }) => eq(fields.key, existing.key),
		})
		const delivery = current ? deliveryOf(current) : existing

		return {
			delivery,
			outcome: delivery.status === 'sent' ? 'sent' : 'busy',
		}
	}
}
