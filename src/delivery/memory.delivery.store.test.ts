import { describe, expect, it } from 'vitest'

import type { NotificationDeliveryClaimInput } from '@/delivery/delivery.store.js'
import { MemoryNotificationDeliveryStore } from '@/delivery/memory.delivery.store.js'

const T0 = new Date('2026-01-01T00:00:00.000Z')

function claimAt(
	now: Date,
	overrides: Partial<NotificationDeliveryClaimInput> = {},
): NotificationDeliveryClaimInput {
	return {
		channel: 'email',
		key: 'email:custody.stay_received:usr_1:cst_1',
		lease_milliseconds: 60_000,
		now,
		recipient: 'usr_1',
		topic: 'custody.stay_received',
		user_id: 'usr_1',
		workspace_id: 'wsp_1',
		...overrides,
	}
}

function later(milliseconds: number): Date {
	return new Date(T0.getTime() + milliseconds)
}

describe('MemoryNotificationDeliveryStore', () => {
	it('creates the delivery on the first claim, held by that worker', async () => {
		const store = new MemoryNotificationDeliveryStore()

		const claim = await store.claim(claimAt(T0))

		expect(claim).toEqual({
			delivery: {
				attempts: 1,
				channel: 'email',
				created_at: T0,
				delivery_id: 'delivery-1',
				error_code: null,
				key: 'email:custody.stay_received:usr_1:cst_1',
				lease_expires_at: later(60_000),
				provider_message_id: null,
				recipient: 'usr_1',
				sent_at: null,
				status: 'sending',
				topic: 'custody.stay_received',
				updated_at: T0,
				user_id: 'usr_1',
				workspace_id: 'wsp_1',
			},
			outcome: 'claimed',
		})
	})

	it('answers busy while the lease holds, and hands it over once it ran out', async () => {
		const store = new MemoryNotificationDeliveryStore()

		await store.claim(claimAt(T0))

		expect((await store.claim(claimAt(later(59_999)))).outcome).toBe('busy')

		const takenOver = await store.claim(claimAt(later(60_000)))

		expect(takenOver.outcome).toBe('claimed')
		expect(takenOver.delivery.attempts).toBe(2)
	})

	it('skips a sent delivery for good, and claims a failed one again', async () => {
		const store = new MemoryNotificationDeliveryStore()
		const other = claimAt(T0, {
			key: 'other',
		})

		await store.claim(claimAt(T0))
		await store.markSent({
			at: later(1),
			key: 'email:custody.stay_received:usr_1:cst_1',
			provider_message_id: 'ses-1',
		})
		await store.claim(other)
		await store.markFailed({
			at: later(2),
			attempts: 1,
			error_code: 'notifications.transport_failed',
			key: 'other',
		})

		expect(await store.claim(claimAt(later(3)))).toMatchObject({
			delivery: {
				lease_expires_at: null,
				provider_message_id: 'ses-1',
				sent_at: later(1),
				status: 'sent',
			},
			outcome: 'sent',
		})
		expect(store.deliveries[1]).toMatchObject({
			error_code: 'notifications.transport_failed',
			lease_expires_at: null,
			status: 'failed',
		})
		expect((await store.claim(other)).outcome).toBe('claimed')
	})

	it('keeps sent what the next worker sent when the one it replaced fails late', async () => {
		const store = new MemoryNotificationDeliveryStore()
		const first = await store.claim(claimAt(T0))
		const key = first.delivery.key
		const next = await store.claim(claimAt(later(3_600_000)))

		expect(next.outcome).toBe('claimed')
		await store.markSent({
			at: later(3_600_001),
			key,
			provider_message_id: 'ses-1',
		})
		await store.markFailed({
			at: later(3_600_002),
			attempts: first.delivery.attempts,
			error_code: 'x',
			key,
		})

		expect((await store.claim(claimAt(later(9_000_000)))).outcome).toBe('sent')
	})

	it('ignores a mark for a key it never claimed, and forgets everything on clear', async () => {
		const store = new MemoryNotificationDeliveryStore()

		await store.markSent({
			at: T0,
			key: 'unknown',
			provider_message_id: null,
		})
		await store.markFailed({
			at: T0,
			attempts: 1,
			error_code: 'x',
			key: 'unknown',
		})

		expect(store.deliveries).toEqual([])

		await store.claim(claimAt(T0))
		store.clear()

		expect(store.deliveries).toEqual([])
		expect((await store.claim(claimAt(T0))).outcome).toBe('claimed')
	})

	it('treats a negative lease as none', async () => {
		const store = new MemoryNotificationDeliveryStore()

		await store.claim(
			claimAt(T0, {
				lease_milliseconds: -5,
			}),
		)

		expect((await store.claim(claimAt(T0))).outcome).toBe('claimed')
	})
})
