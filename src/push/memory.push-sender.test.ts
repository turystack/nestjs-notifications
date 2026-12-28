import { describe, expect, it, vi } from 'vitest'

import { MemoryNotificationPushSender } from '@/push/memory.push-sender.js'
import type { NotificationPushMessage } from '@/push/push.types.js'

function message(token: string): NotificationPushMessage {
	return {
		body: 'Bike 12m',
		device: {
			audience: 'member',
			created_at: new Date('2026-01-01T00:00:00.000Z'),
			invalidated_at: null,
			platform: 'apns',
			push_device_id: 'push-device-1',
			revoked_at: null,
			session_id: null,
			token,
			user_id: 'usr_1',
		},
		notification_id: 'notification-1',
		open: '/custody/stays/cst_1',
		title: 'Received',
		topic: 'custody.stay_received',
	}
}

describe('MemoryNotificationPushSender', () => {
	it('keeps each push with an id never reused, and tells the subscribers', async () => {
		const sender = new MemoryNotificationPushSender()
		const listener = vi.fn()
		const stop = sender.subscribe(listener)

		expect(await sender.send(message('a'))).toEqual({
			outcome: 'sent',
			provider_message_id: 'memory-1',
		})
		stop()
		sender.clear()
		await sender.send(message('b'))

		expect(listener).toHaveBeenCalledOnce()
		expect(sender.sent).toEqual([
			{
				...message('b'),
				messageId: 'memory-2',
			},
		])
	})

	it('answers invalid_token for a token a provider would refuse, keeping nothing', async () => {
		const sender = new MemoryNotificationPushSender()

		sender.invalidTokens.add('gone')

		expect(await sender.send(message('gone'))).toEqual({
			outcome: 'invalid_token',
			reason: 'Unregistered',
		})
		expect(sender.sent).toEqual([])
		expect(sender.name).toBe('memory')
	})
})
