import { Global, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { describe, expect, it, vi } from 'vitest'

import { NOTIFICATION_REALTIME_PUBLISHER } from '@/notifications.constants.js'
import { NotificationsModule } from '@/notifications.module.js'
import type { NotificationsModuleOptions } from '@/notifications.types.js'
import { FixtureRecipients } from '@/templates.fixture.js'

import { realtimeChannel } from '@/realtime/realtime.publisher.js'
import { RealtimeService } from '@/realtime/realtime.service.js'

const ENDPOINT =
	'https://abcdefghijklmnopqrstuvwxyz.appsync-api.us-east-1.amazonaws.com/event'

function options(
	overrides: Partial<NotificationsModuleOptions> = {},
): NotificationsModuleOptions {
	return {
		recipients: FixtureRecipients,
		topics: [],
		...overrides,
	}
}

async function boot(imports: unknown[]) {
	const app = await Test.createTestingModule({
		imports: imports as never[],
	}).compile()

	await app.init()

	return app
}

const event = {
	conversation_id: 'cnv_1',
	type: 'message.created',
}

describe('NotificationsModule.forRoot — push and realtime', () => {
	it('publishes through AppSync Events when realtime names an endpoint', async () => {
		const fetch = vi.fn(
			async () =>
				new Response(
					JSON.stringify({
						failed: [],
						successful: [],
					}),
				),
		)
		const app = await boot([
			NotificationsModule.forRoot(
				options({
					realtime: {
						credentials: {
							accessKeyId: 'AKID',
							secretAccessKey: 'secret',
						},
						endpoint: ENDPOINT,
						fetch: fetch as never,
						namespaces: [
							'user',
							'chat',
						],
					},
				}),
			),
		])

		app
			.get(RealtimeService)
			.publish(realtimeChannel('chat', 'conversation', 'cnv_1'), event)

		await vi.waitFor(() => {
			expect(fetch).toHaveBeenCalledTimes(1)
		})
		const [, init] = fetch.mock.calls[0] as unknown as [
			unknown,
			RequestInit,
		]

		expect(JSON.parse(String(init.body))).toMatchObject({
			channel: '/chat/conversation/cnv-1',
		})
		await app.close()
	})

	it('prefers a provider under the token to the configured publisher', async () => {
		const provided = {
			name: 'custom',
			publish: vi.fn(async () => undefined),
		}

		@Global()
		@Module({
			exports: [
				NOTIFICATION_REALTIME_PUBLISHER,
			],
			providers: [
				{
					provide: NOTIFICATION_REALTIME_PUBLISHER,
					useValue: provided,
				},
			],
		})
		class RealtimeProviderModule {}

		const app = await boot([
			RealtimeProviderModule,
			NotificationsModule.forRoot(
				options({
					realtime: {
						endpoint: ENDPOINT,
					},
				}),
			),
		])

		app.get(RealtimeService).publish('/user/usr-1', event)

		expect(provided.publish).toHaveBeenCalledWith({
			channel: '/user/usr-1',
			event,
		})
		await app.close()
	})

	it('fails the boot on live push without a provider, and on a namespace AppSync refuses', async () => {
		await expect(
			boot([
				NotificationsModule.forRoot(
					options({
						push: {
							delivery: 'live',
						},
					}),
				),
			]),
		).rejects.toThrow(/PUSH_DELIVERY=live needs APNs/)
		await expect(
			boot([
				NotificationsModule.forRoot(
					options({
						realtime: {
							endpoint: ENDPOINT,
							namespaces: [
								'chat_rooms',
							],
						},
					}),
				),
			]),
		).rejects.toThrow(/REALTIME_EVENTS_NAMESPACES names "chat_rooms"/)
	})
})
