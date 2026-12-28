import { describe, expect, it } from 'vitest'

import { NotificationPushDeviceNotFoundError } from '@/notifications.errors.js'
import { servicesFixture } from '@/services.fixture.js'

const clock = new Date('2026-01-01T00:00:00.000Z')

describe('NotificationPushDeviceService', () => {
	it('registers a device at the module’s clock and revokes it', async () => {
		const { pushDevices } = await servicesFixture()

		const device = await pushDevices.register({
			audience: 'member',
			platform: 'apns',
			token: 'tok',
			user_id: 'usr_ana',
		})

		expect(device).toMatchObject({
			created_at: clock,
			platform: 'apns',
			revoked_at: null,
			user_id: 'usr_ana',
		})
		expect(
			(
				await pushDevices.revoke({
					push_device_id: device.push_device_id,
					user_id: 'usr_ana',
				})
			).revoked_at,
		).toEqual(clock)
	})

	it('revokes the devices of a session that ended', async () => {
		const { pushDevices } = await servicesFixture()

		await pushDevices.register({
			audience: 'member',
			platform: 'fcm',
			session_id: 'ses_1',
			token: 'tok',
			user_id: 'usr_ana',
		})

		expect(
			await pushDevices.revokeBySession({
				session_id: 'ses_1',
				user_id: 'usr_ana',
			}),
		).toBe(1)
	})

	it('answers 404 for a device the person does not have', async () => {
		const { pushDevices } = await servicesFixture()
		const device = await pushDevices.register({
			audience: 'member',
			platform: 'fcm',
			token: 'tok',
			user_id: 'usr_ana',
		})

		await expect(
			pushDevices.revoke({
				push_device_id: device.push_device_id,
				user_id: 'usr_bia',
			}),
		).rejects.toBeInstanceOf(NotificationPushDeviceNotFoundError)
	})
})
