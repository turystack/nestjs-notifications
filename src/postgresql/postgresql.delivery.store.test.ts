import 'reflect-metadata'

import { describe, expect, it } from 'vitest'

import { PostgresqlNotificationDeliveryStore } from '@/postgresql/postgresql.delivery.store.js'
import { memoryRepository } from '@/postgresql/postgresql.fixture.js'
import type { NotificationRepository } from '@/postgresql/postgresql.repository.js'

function setup() {
	const table = memoryRepository({
		key: 'notification_delivery_id',
	})

	return {
		repository: table.repository,
		rows: table.rows,
		store: new PostgresqlNotificationDeliveryStore(table.repository),
	}
}

const now = new Date('2026-01-01T00:00:00.000Z')
const later = (milliseconds: number) => new Date(now.getTime() + milliseconds)

function claim(at = now) {
	return {
		channel: 'email' as const,
		key: 'email:custody.stay_received:usr_ana:cst_1',
		lease_milliseconds: 60_000,
		now: at,
		recipient: 'usr_ana',
		topic: 'custody.stay_received',
		user_id: 'usr_ana',
		workspace_id: 'wsp_1',
	}
}

describe('PostgresqlNotificationDeliveryStore', () => {
	it('keeps held or sent what the next worker took when the one it replaced fails late', async () => {
		const { store } = setup()
		const first = await store.claim(claim())
		const failLate = () =>
			store.markFailed({
				at: later(60_002),
				attempts: first.delivery.attempts,
				error_code: 'x',
				key: claim().key,
			})

		expect((await store.claim(claim(later(60_001)))).outcome).toBe('claimed')
		await failLate()
		expect((await store.claim(claim(later(60_003)))).outcome).toBe('busy')

		await store.markSent({
			at: later(60_004),
			key: claim().key,
			provider_message_id: 'ses-1',
		})
		await failLate()
		expect((await store.claim(claim(later(200_000)))).outcome).toBe('sent')
	})

	it('creates the delivery on the first claim and holds it for the lease', async () => {
		const { store } = setup()

		const first = await store.claim(claim())

		expect(first.outcome).toBe('claimed')
		expect(first.delivery).toMatchObject({
			attempts: 1,
			channel: 'email',
			created_at: now,
			error_code: null,
			lease_expires_at: later(60_000),
			provider_message_id: null,
			recipient: 'usr_ana',
			sent_at: null,
			status: 'sending',
			user_id: 'usr_ana',
			workspace_id: 'wsp_1',
		})
		expect(first.delivery.delivery_id).toMatch(/^ntd_/)
		expect((await store.claim(claim(later(1000)))).outcome).toBe('busy')
	})

	it('takes over a failed delivery or an expired lease, counting the attempt', async () => {
		const { store } = setup()

		await store.claim(claim())
		await store.markFailed({
			at: later(1),
			attempts: 1,
			error_code: 'notifications.transport_failed',
			key: claim().key,
		})

		const retried = await store.claim(claim(later(2)))

		expect(retried.outcome).toBe('claimed')
		expect(retried.delivery).toMatchObject({
			attempts: 2,
			status: 'sending',
		})

		const afterLease = await store.claim(claim(later(70_000)))

		expect(afterLease.outcome).toBe('claimed')
		expect(afterLease.delivery.attempts).toBe(3)
	})

	it('skips a delivery already sent, with its provider id', async () => {
		const { store } = setup()

		await store.claim(claim())
		await store.markSent({
			at: later(5),
			key: claim().key,
			provider_message_id: 'ses-1',
		})

		const again = await store.claim(claim(later(10)))

		expect(again.outcome).toBe('sent')
		expect(again.delivery).toMatchObject({
			error_code: null,
			lease_expires_at: null,
			provider_message_id: 'ses-1',
			sent_at: later(5),
			status: 'sent',
		})
	})

	it('answers busy — or sent — when another worker’s update took it first', async () => {
		const { repository, rows, store } = setup()

		await store.claim(claim())
		await store.markFailed({
			at: later(1),
			attempts: 1,
			error_code: 'x',
			key: claim().key,
		})

		const racing: NotificationRepository = {
			...repository,
			updateMany: async (options) => {
				// The other worker's claim lands between this one's read and update.
				Object.assign(rows[0] as object, {
					attempts: 2,
					lease_expires_at: later(60_000),
					status: 'sending',
				})

				return repository.updateMany(options)
			},
		}
		const loser = new PostgresqlNotificationDeliveryStore(racing)

		expect((await loser.claim(claim(later(2)))).outcome).toBe('busy')

		Object.assign(rows[0] as object, {
			status: 'failed',
		})

		const lateSent: NotificationRepository = {
			...repository,
			updateMany: async (options) => {
				Object.assign(rows[0] as object, {
					status: 'sent',
				})

				return repository.updateMany(options)
			},
		}

		expect(
			(
				await new PostgresqlNotificationDeliveryStore(lateSent).claim(
					claim(later(3)),
				)
			).outcome,
		).toBe('sent')

		const vanished: NotificationRepository = {
			...repository,
			findFirst: async () => undefined,
			updateMany: async () => [],
		}

		Object.assign(rows[0] as object, {
			status: 'failed',
		})

		expect(
			(
				await new PostgresqlNotificationDeliveryStore(vanished).claim(
					claim(later(4)),
				)
			).outcome,
		).toBe('busy')
	})
})
