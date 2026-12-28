import { describe, expect, it } from 'vitest'

import { MemoryNotificationRealtimePublisher } from '@/realtime/memory.realtime.publisher.js'
import {
	decodeRealtimeSegment,
	encodeRealtimeSegment,
	isRealtimeChannel,
	type NotificationRealtimeEvent,
	realtimeChannel,
	realtimeNamespaceOf,
	userRealtimeChannel,
} from '@/realtime/realtime.publisher.js'

const event: NotificationRealtimeEvent = {
	audience: 'member',
	category: 'custody',
	notification_id: 'notification-1',
	organization_id: null,
	topic: 'custody.stay_received',
	type: 'notification.created',
	workspace_id: null,
}

describe('realtime channels', () => {
	it('is the person’s own channel, the id encoded for AppSync', () => {
		expect(userRealtimeChannel('usr_00VdDB0dsU6VR8YL7XH7stf4')).toBe(
			'/user/usr-00VdDB0dsU6VR8YL7XH7stf4',
		)
	})

	it('encodes the underscore of a prefixed id and decodes it back', () => {
		expect(encodeRealtimeSegment('cnv_1')).toBe('cnv-1')
		expect(decodeRealtimeSegment('cnv-1')).toBe('cnv_1')
	})

	it('builds a room from segments, refusing what AppSync refuses', () => {
		expect(realtimeChannel('chat', 'conversation', 'cnv_1')).toBe(
			'/chat/conversation/cnv-1',
		)
		expect(() => realtimeChannel()).toThrow(/no channel/)
		expect(realtimeChannel('a', 'b', 'c', 'd', 'e')).toBe('/a/b/c/d/e')
		expect(() => realtimeChannel('a', 'b', 'c', 'd', 'e', 'f')).toThrow(
			/no channel/,
		)
		expect(() => realtimeChannel('chat', 'a b')).toThrow(/no channel/)
		expect(() => realtimeChannel('x'.repeat(51))).toThrow(/no channel/)
		expect(() => realtimeChannel('')).toThrow(/no channel/)
	})

	it('reads a channel’s namespace, its first segment', () => {
		expect(realtimeNamespaceOf('/chat/conversation/cnv-1')).toBe('chat')
		expect(realtimeNamespaceOf(userRealtimeChannel('usr_1'))).toBe('user')
	})

	it('tells a channel the lib accepts', () => {
		expect(isRealtimeChannel('/user/usr-1')).toBe(true)
		expect(isRealtimeChannel('/a/b/c/d/e')).toBe(true)
		expect(isRealtimeChannel('/a/b/c/d/e/f')).toBe(false)
		expect(isRealtimeChannel('user/usr-1')).toBe(false)
		expect(isRealtimeChannel('/user/usr_1')).toBe(false)
		expect(isRealtimeChannel('/user/*')).toBe(false)
		expect(isRealtimeChannel(42)).toBe(false)
	})
})

describe('MemoryNotificationRealtimePublisher', () => {
	it('keeps each event with its channel, readable by channel', async () => {
		const publisher = new MemoryNotificationRealtimePublisher()

		await publisher.publish({
			channel: '/user/usr_1',
			event,
		})
		await publisher.publish({
			channel: '/user/usr_2',
			event,
		})

		expect(publisher.publishedTo('/user/usr_1')).toEqual([
			{
				channel: '/user/usr_1',
				event,
			},
		])
		expect(publisher.published).toHaveLength(2)

		publisher.clear()

		expect(publisher.published).toEqual([])
		expect(publisher.name).toBe('memory')
	})
})
