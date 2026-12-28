import 'reflect-metadata'

import { describe, expect, it } from 'vitest'

import { memoryRepository } from '@/postgresql/postgresql.fixture.js'
import { PostgresqlNotificationPushDeviceStore } from '@/postgresql/postgresql.push-device.store.js'

function setup() {
	const table = memoryRepository({
		defaults: () => ({
			invalidated_at: null,
			invalidation_reason: null,
			revoked_at: null,
			session_id: null,
		}),
		key: 'notification_push_device_id',
	})

	return {
		rows: table.rows,
		store: new PostgresqlNotificationPushDeviceStore(table.repository),
	}
}

const at = (minute: number) =>
	new Date(`2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`)

describe('PostgresqlNotificationPushDeviceStore', () => {
	it('registers a device, and moves it to whoever registers the same token again, active', async () => {
		const { rows, store } = setup()

		const first = await store.register({
			at: at(1),
			audience: 'member',
			platform: 'apns',
			token: 'tok',
			user_id: 'usr_ana',
		})

		await store.markInvalid({
			at: at(2),
			push_device_id: first.push_device_id,
			reason: 'Unregistered',
		})

		const moved = await store.register({
			at: at(3),
			audience: 'member',
			platform: 'apns',
			token: 'tok',
			user_id: 'usr_bia',
		})

		expect(rows).toHaveLength(1)
		expect(moved).toEqual({
			...first,
			invalidated_at: null,
			revoked_at: null,
			user_id: 'usr_bia',
		})
		expect(
			await store.findActiveByUser({
				user_id: 'usr_bia',
			}),
		).toHaveLength(1)
		expect(
			await store.findActiveByUser({
				user_id: 'usr_ana',
			}),
		).toEqual([])
	})

	it('revokes only the person’s device, keeping the first instant', async () => {
		const { store } = setup()
		const device = await store.register({
			at: at(1),
			audience: 'member',
			platform: 'fcm',
			token: 'tok',
			user_id: 'usr_ana',
		})

		expect(
			(
				await store.revoke({
					at: at(2),
					push_device_id: device.push_device_id,
					user_id: 'usr_ana',
				})
			)?.revoked_at,
		).toEqual(at(2))
		expect(
			(
				await store.revoke({
					at: at(3),
					push_device_id: device.push_device_id,
					user_id: 'usr_ana',
				})
			)?.revoked_at,
		).toEqual(at(2))
		expect(
			await store.revoke({
				at: at(3),
				push_device_id: device.push_device_id,
				user_id: 'usr_bia',
			}),
		).toBeUndefined()
		expect(
			await store.findActiveByUser({
				user_id: 'usr_ana',
			}),
		).toEqual([])
	})

	it('revokes the devices of a session, not one that signed in again since then', async () => {
		const { rows, store } = setup()
		const register = (token: string, session_id: string) =>
			store.register({
				at: at(1),
				audience: 'member',
				platform: 'fcm',
				session_id,
				token,
				user_id: 'usr_ana',
			})

		await register('ended', 'ses_1')
		await register('back', 'ses_1')
		await register('back', 'ses_2')

		const revoke = (minute: number) =>
			store.revokeBySession({
				at: at(minute),
				session_id: 'ses_1',
				user_id: 'usr_ana',
			})

		expect(await revoke(2)).toBe(1)
		expect(await revoke(3)).toBe(0)
		expect(rows[0]).toMatchObject({
			revoked_at: at(2),
			token: 'ended',
		})
		expect(
			(
				await store.findActiveByUser({
					user_id: 'usr_ana',
				})
			).map(({ session_id, token }) => `${session_id}:${token}`),
		).toEqual([
			'ses_2:back',
		])
	})

	it('marks a token a provider refused once, with its reason', async () => {
		const { rows, store } = setup()
		const device = await store.register({
			at: at(1),
			audience: 'member',
			platform: 'fcm',
			token: 'tok',
			user_id: 'usr_ana',
		})

		await store.markInvalid({
			at: at(2),
			push_device_id: device.push_device_id,
			reason: 'UNREGISTERED',
		})
		await store.markInvalid({
			at: at(3),
			push_device_id: device.push_device_id,
			reason: 'INVALID_ARGUMENT',
		})

		expect(rows[0]).toMatchObject({
			invalidated_at: at(2),
			invalidation_reason: 'UNREGISTERED',
		})
	})
})
