import { describe, expect, it } from 'vitest'

import { MemoryNotificationPushDeviceStore } from '@/push/memory.push-device.store.js'

const AT = new Date('2026-01-01T00:00:00.000Z')

describe('MemoryNotificationPushDeviceStore', () => {
	it('registers a device and lists the person’s active ones', async () => {
		const store = new MemoryNotificationPushDeviceStore()

		const device = await store.register({
			at: AT,
			audience: 'member',
			platform: 'apns',
			token: 'token-1',
			user_id: 'usr_1',
		})

		expect(device).toEqual({
			audience: 'member',
			created_at: AT,
			invalidated_at: null,
			platform: 'apns',
			push_device_id: 'push-device-1',
			revoked_at: null,
			session_id: null,
			token: 'token-1',
			user_id: 'usr_1',
		})
		expect(
			await store.findActiveByUser({
				user_id: 'usr_1',
			}),
		).toEqual([
			device,
		])
	})

	it('leaves out a revoked and an invalidated device', async () => {
		const store = new MemoryNotificationPushDeviceStore()

		for (const token of [
			'a',
			'b',
			'c',
		]) {
			await store.register({
				at: AT,
				audience: 'member',
				platform: 'fcm',
				token,
				user_id: 'usr_1',
			})
		}

		const revoked = await store.revoke({
			at: AT,
			push_device_id: 'push-device-1',
			user_id: 'usr_1',
		})

		await store.markInvalid({
			at: AT,
			push_device_id: 'push-device-2',
			reason: 'UNREGISTERED',
		})
		await store.markInvalid({
			at: AT,
			push_device_id: 'push-device-unknown',
			reason: 'UNREGISTERED',
		})

		expect(revoked?.revoked_at).toEqual(AT)
		expect(
			(
				await store.findActiveByUser({
					user_id: 'usr_1',
				})
			).map(({ token }) => token),
		).toEqual([
			'c',
		])
	})

	it('revokes only the person’s own device', async () => {
		const store = new MemoryNotificationPushDeviceStore()

		await store.register({
			at: AT,
			audience: 'member',
			platform: 'fcm',
			token: 'a',
			user_id: 'usr_1',
		})

		expect(
			await store.revoke({
				at: AT,
				push_device_id: 'push-device-1',
				user_id: 'usr_2',
			}),
		).toBeUndefined()
	})

	it('revokes the devices of a session, not one that signed in again since then', async () => {
		const store = new MemoryNotificationPushDeviceStore()
		const register = (token: string, session_id: string | null) =>
			store.register({
				at: AT,
				audience: 'member',
				platform: 'fcm',
				session_id,
				token,
				user_id: 'usr_1',
			})

		await register('ended', 'ses_1')
		await register('back', 'ses_1')
		await register('back', 'ses_2')
		await register('without', null)

		const end = {
			at: AT,
			session_id: 'ses_1',
			user_id: 'usr_1',
		}

		expect(
			await store.revokeBySession({
				...end,
				user_id: 'usr_2',
			}),
		).toBe(0)
		expect(await store.revokeBySession(end)).toBe(1)
		expect(await store.revokeBySession(end)).toBe(0)
		expect(
			(
				await store.findActiveByUser({
					user_id: 'usr_1',
				})
			).map(({ token }) => token),
		).toEqual([
			'back',
			'without',
		])
	})

	it('moves a token registered again to the person signing in, active again', async () => {
		const store = new MemoryNotificationPushDeviceStore()

		await store.register({
			at: AT,
			audience: 'member',
			platform: 'apns',
			token: 'phone',
			user_id: 'usr_1',
		})
		await store.markInvalid({
			at: AT,
			push_device_id: 'push-device-1',
			reason: 'BadDeviceToken',
		})

		const moved = await store.register({
			at: AT,
			audience: 'member',
			platform: 'apns',
			token: 'phone',
			user_id: 'usr_2',
		})

		expect(moved).toMatchObject({
			invalidated_at: null,
			push_device_id: 'push-device-1',
			revoked_at: null,
			user_id: 'usr_2',
		})
		expect(store.devices).toHaveLength(1)

		store.clear()

		expect(store.devices).toEqual([])
	})
})
