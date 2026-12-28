import { Test } from '@nestjs/testing'
import { describe, expect, it, vi } from 'vitest'

import { NotificationRealtimeChannelInvalidError } from '@/notifications.errors.js'
import type { NotificationsLogger } from '@/notifications.runtime.js'
import { createNotificationsTestingModule } from '@/testing.js'

import { realtimeChannel } from '@/realtime/realtime.publisher.js'
import { RealtimeService } from '@/realtime/realtime.service.js'

async function setup(publish?: (input: unknown) => Promise<void>): Promise<{
	logger: NotificationsLogger
	notifications: ReturnType<typeof createNotificationsTestingModule>
	realtimeService: RealtimeService
}> {
	const logger = {
		error: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
	}
	const notifications = createNotificationsTestingModule({
		logger,
		...(publish && {
			stores: {
				realtime: {
					name: 'appsync',
					publish,
				},
			},
		}),
		topics: [],
	})
	const app = await Test.createTestingModule({
		imports: [
			notifications.module,
		],
	}).compile()

	return {
		logger,
		notifications,
		realtimeService: app.get(RealtimeService),
	}
}

const room = realtimeChannel('chat', 'conversation', 'cnv_1')
const created = {
	conversation_id: 'cnv_1',
	message_id: 'msg_1',
	type: 'message.created',
}

describe('RealtimeService', () => {
	it('publishes one event to the channel, through the app’s publisher', async () => {
		const { notifications, realtimeService } = await setup()

		expect(realtimeService.publish(room, created)).toBeUndefined()
		expect(notifications.stores.realtime.published).toEqual([
			{
				channel: '/chat/conversation/cnv-1',
				event: created,
			},
		])
	})

	it('logs a failed publish and never throws it', async () => {
		const { logger, realtimeService } = await setup(async () => {
			throw new Error('down')
		})

		realtimeService.publish(room, created)

		await vi.waitFor(() => {
			expect(logger.error).toHaveBeenCalledWith('realtime publish failed', {
				cause: 'Error',
				channel: room,
				publisher: 'appsync',
				type: 'message.created',
			})
		})
	})

	it('refuses a channel AppSync refuses and an event without a type', async () => {
		const { notifications, realtimeService } = await setup()

		expect(() =>
			realtimeService.publish('/chat/conversation/cnv_1', created),
		).toThrow(NotificationRealtimeChannelInvalidError)
		expect(() =>
			realtimeService.publish(room, {
				type: '',
			}),
		).toThrow(NotificationRealtimeChannelInvalidError)
		expect(() => realtimeService.publish(room, null as never)).toThrow(
			NotificationRealtimeChannelInvalidError,
		)
		expect(notifications.stores.realtime.published).toEqual([])
	})
})
