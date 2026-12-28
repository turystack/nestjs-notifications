import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { NotificationService } from '@/notification.service.js'
import {
	NotificationPayloadInvalidError,
	NotificationRealtimeChannelInvalidError,
	NotificationRecipientsInvalidError,
} from '@/notifications.errors.js'
import {
	ana,
	fixtureDirectory,
	fixtureTopicList,
	stayReceived,
} from '@/notifications.fixture.js'
import type {
	NotificationsLogger,
	NotificationsRuntime,
} from '@/notifications.runtime.js'
import { createNotificationsTestingModule } from '@/testing.js'

import { MemoryNotificationRealtimePublisher } from '@/realtime/memory.realtime.publisher.js'
import {
	type NotificationRealtimePublisher,
	realtimeChannel,
} from '@/realtime/realtime.publisher.js'
import { defineTopic, isRealtimeOnlyTopic } from '@/topic/topic.define.js'

const chatTyping = defineTopic({
	audience: 'member',
	category: 'chat',
	channels: {
		realtime: true,
	},
	id: 'chat.typing',
	payload: z.object({
		conversation_id: z.string(),
		user_id: z.string(),
	}),
})

const typingPayload = {
	conversation_id: 'cnv_1',
	user_id: 'usr_ana',
}

const room = realtimeChannel('chat', 'conversation', 'cnv_1')

function setup(realtime?: NotificationRealtimePublisher) {
	const logger = {
		error: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
	} satisfies NotificationsLogger
	const notifications = createNotificationsTestingModule({
		logger,
		recipients: fixtureDirectory,
		...(realtime && {
			stores: {
				realtime,
			},
		}),
		topics: [
			...fixtureTopicList,
			chatTyping,
		],
	})

	return {
		...notifications,
		logger,
	}
}

describe('isRealtimeOnlyTopic', () => {
	it('is true only when realtime is the one channel', () => {
		expect(isRealtimeOnlyTopic(chatTyping)).toBe(true)
		expect(
			isRealtimeOnlyTopic({
				channels: {
					inApp: true,
					realtime: true,
				},
			}),
		).toBe(false)
		expect(
			isRealtimeOnlyTopic({
				channels: {
					inApp: true,
				},
			}),
		).toBe(false)
	})
})

describe('NotificationService.send — a realtime-only topic', () => {
	it('publishes the parsed payload once, to the room, and queues nothing', () => {
		const notifications = setup()

		notifications.service.send(chatTyping, {
			channel: room,
			identifier: 'cnv_1:usr_ana',
			payload: typingPayload,
		})

		expect(room).toBe('/chat/conversation/cnv-1')
		expect(notifications.queued).toEqual([])
		expect(notifications.stores.realtime.published).toEqual([
			{
				channel: '/chat/conversation/cnv-1',
				event: {
					audience: 'member',
					category: 'chat',
					payload: typingPayload,
					topic: 'chat.typing',
					type: 'notification.realtime',
					workspace_id: null,
				},
			},
		])
	})

	it('needs no publisher in the process', () => {
		const realtime = new MemoryNotificationRealtimePublisher()
		const runtime = {
			logger: {
				error: vi.fn(),
				info: vi.fn(),
				warn: vi.fn(),
			},
			stores: () => ({
				realtime,
			}),
			topics: {
				get: (id: string) => (id === chatTyping.id ? chatTyping : undefined),
			},
		} as unknown as NotificationsRuntime
		const service = new NotificationService(runtime)

		service.send(chatTyping, {
			channel: room,
			identifier: 'cnv_1:usr_ana',
			payload: typingPayload,
			workspace_id: 'wsp_1',
		})

		expect(realtime.published).toHaveLength(1)
		expect(realtime.published[0]?.event.workspace_id).toBe('wsp_1')
	})

	it('swallows and logs a publisher that rejects, and one that throws', async () => {
		const rejecting = {
			name: 'appsync',
			publish: vi.fn(async () => {
				throw new TypeError('network down')
			}),
		}
		const notifications = setup(rejecting)

		expect(() =>
			notifications.service.send(chatTyping, {
				channel: room,
				identifier: 'cnv_1:usr_ana',
				payload: typingPayload,
			}),
		).not.toThrow()
		await vi.waitFor(() => {
			expect(notifications.logger.error).toHaveBeenCalledWith(
				'realtime publish failed',
				{
					cause: 'TypeError',
					channel: room,
					identifier: 'cnv_1:usr_ana',
					publisher: 'appsync',
					topic: 'chat.typing',
					type: 'notification.realtime',
				},
			)
		})

		const throwing = {
			name: 'broken',
			publish: () => {
				throw 'not an error'
			},
		} as unknown as NotificationRealtimePublisher
		const second = setup(throwing)

		second.service.send(chatTyping, {
			channel: room,
			identifier: 'cnv_1:usr_ana',
			payload: typingPayload,
		})

		expect(second.logger.error).toHaveBeenCalledWith(
			'realtime publish failed',
			expect.objectContaining({
				cause: 'unknown',
				publisher: 'broken',
			}),
		)
	})

	it('refuses recipients, and a channel AppSync would refuse, publishing nothing', () => {
		const notifications = setup()
		let caught: unknown

		try {
			notifications.service.send(chatTyping, {
				channel: room,
				identifier: 'cnv_1:usr_ana',
				payload: typingPayload,
				recipient_user_ids: [
					'usr_bia',
				],
			} as never)
		} catch (error) {
			caught = error
		}

		expect(caught).toBeInstanceOf(NotificationRecipientsInvalidError)
		expect((caught as NotificationRecipientsInvalidError).reason).toBe(
			'realtime_only',
		)

		for (const channel of [
			undefined,
			'chat/conversation/cnv-1',
			'/chat/conversation/cnv_1',
			'/a/b/c/d/e/f',
		]) {
			expect(() =>
				notifications.service.send(chatTyping, {
					channel: channel as string,
					identifier: 'cnv_1:usr_ana',
					payload: typingPayload,
				}),
			).toThrow(NotificationRealtimeChannelInvalidError)
		}

		expect(notifications.stores.realtime.published).toEqual([])
	})

	it('still validates the payload before anything is published', () => {
		const notifications = setup()

		expect(() =>
			notifications.service.send(chatTyping, {
				channel: room,
				identifier: 'cnv_1:usr_ana',
				payload: {
					conversation_id: 1,
				} as never,
			}),
		).toThrow(NotificationPayloadInvalidError)
		expect(notifications.stores.realtime.published).toEqual([])
	})
})

describe('NotificationService.send — a queued topic', () => {
	it('refuses a channel: only a realtime-only topic goes to a room', () => {
		const notifications = setup()
		let caught: unknown

		try {
			notifications.service.send(stayReceived, {
				channel: room,
				identifier: 'cst_1',
				payload: {
					custody_stay_id: 'cst_1',
					gear_name: 'Bike 12m',
				},
				recipient_user_ids: [
					ana.user_id,
				],
			} as never)
		} catch (error) {
			caught = error
		}

		expect((caught as NotificationRecipientsInvalidError).reason).toBe(
			'channel',
		)
		expect(notifications.queued).toEqual([])
	})
})
