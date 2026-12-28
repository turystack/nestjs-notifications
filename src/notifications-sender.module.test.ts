import 'reflect-metadata'

import { Global, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ConfigModule, envSchema } from '@turystack/nestjs-config'
import { PublisherService } from '@turystack/nestjs-events/publisher'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { NotificationRequested } from '@/notification.event.js'
import { NotificationPipeline } from '@/notification.pipeline.js'
import { NotificationService } from '@/notification.service.js'
import {
	EMAIL_HEADERS,
	NOTIFICATION_REALTIME_PUBLISHER,
	NOTIFICATIONS_RUNTIME,
} from '@/notifications.constants.js'
import { NotificationPublisherMissingError } from '@/notifications.errors.js'
import { ana, fixtureTopicList, stayReceived } from '@/notifications.fixture.js'
import { NotificationsModule } from '@/notifications.module.js'
import type { NotificationSenderRuntime } from '@/notifications.runtime.js'
import { NotificationsSenderModule } from '@/notifications-sender.module.js'

import { MemoryNotificationRealtimePublisher } from '@/realtime/memory.realtime.publisher.js'
import { realtimeChannel } from '@/realtime/realtime.publisher.js'
import { RealtimeService } from '@/realtime/realtime.service.js'
import type { NotificationRecipientsPort } from '@/recipients/recipients.types.js'

const publish = vi.fn()
const realtime = new MemoryNotificationRealtimePublisher()

@Global()
@Module({
	exports: [
		EMAIL_HEADERS,
		NOTIFICATION_REALTIME_PUBLISHER,
		PublisherService,
	],
	providers: [
		{
			provide: PublisherService,
			useValue: {
				publish,
				track: () => undefined,
			},
		},
		{
			provide: EMAIL_HEADERS,
			useValue: () => ({
				'X-Test-Run': 'run_1',
			}),
		},
		{
			provide: NOTIFICATION_REALTIME_PUBLISHER,
			useValue: realtime,
		},
	],
})
class AppModule {}

const boot = async (
	imports: Parameters<typeof Test.createTestingModule>[0]['imports'],
) => {
	const app = await Test.createTestingModule({
		imports,
	}).compile()

	return app.init()
}

const stay = {
	identifier: 'cst_1',
	payload: {
		custody_stay_id: 'cst_1',
		gear_name: 'Bike 12m',
	},
	recipient_user_ids: [
		ana.user_id,
	],
}

beforeEach(() => {
	publish.mockClear()
	realtime.clear()
})

describe('NotificationsSenderModule', () => {
	it('publishes the same event the full module does, contributors included', async () => {
		const published = []

		for (const module of [
			NotificationsSenderModule.forRoot({
				topics: fixtureTopicList,
			}),
			NotificationsModule.forRoot({
				recipients: class {} as new () => NotificationRecipientsPort,
				topics: fixtureTopicList,
			}),
		]) {
			const app = await boot([
				AppModule,
				module,
			])

			app.get(NotificationService).send(stayReceived, stay)
			published.push(publish.mock.lastCall)
			await app.close()
		}

		expect(published[0]).toEqual(published[1])
		expect(published[0]).toEqual([
			NotificationRequested,
			expect.objectContaining({
				email_headers: {
					'X-Test-Run': 'run_1',
				},
				fact_identifier: 'cst_1',
				identifier: 'custody.stay_received:cst_1',
			}),
		])
	})

	it('publishes to a room, and has nothing that delivers', async () => {
		const app = await boot([
			AppModule,
			NotificationsSenderModule.forRoot({
				topics: [],
			}),
		])
		const channel = realtimeChannel('chat', 'conversation', 'cnv_1')

		app.get(RealtimeService).publish(channel, {
			type: 'message.created',
		})

		expect(realtime.published).toEqual([
			{
				channel,
				event: {
					type: 'message.created',
				},
			},
		])
		expect(() =>
			app.get(NotificationPipeline, {
				strict: false,
			}),
		).toThrow()
	})

	it('reads its options from the configuration', async () => {
		const app = await boot([
			AppModule,
			ConfigModule.register({
				envFilePath: false,
				schema: envSchema('NODE_ENV'),
			}),
			NotificationsSenderModule.forRoot((config) => {
				expect(config).toBeDefined()

				return {
					topics: fixtureTopicList,
				}
			}),
		])

		app.get(NotificationService).send(stayReceived, stay)
		expect(publish).toHaveBeenCalledOnce()
	})

	it('publishes to AppSync with an endpoint, and to its own local outbox with none', async () => {
		const fetchMock = vi.fn(async () => new Response('{}'))
		const channel = realtimeChannel('chat', 'conversation', 'cnv_1')
		const event = {
			type: 'message.created',
		}
		const remote = await boot([
			NotificationsSenderModule.forRoot({
				realtime: {
					credentials: {
						accessKeyId: 'AKIDEXAMPLE',
						secretAccessKey: 'secret',
					},
					endpoint:
						'https://abcdefghijklmnopqrstuvwxyz.appsync-api.us-east-1.amazonaws.com/event',
					fetch: fetchMock as unknown as typeof fetch,
					namespaces: [
						'chat',
					],
				},
				topics: [],
			}),
		])

		remote.get(RealtimeService).publish(channel, event)

		await vi.waitFor(() => {
			expect(fetchMock).toHaveBeenCalledOnce()
		})

		const local = await boot([
			NotificationsSenderModule.forRoot({
				topics: [],
			}),
		])

		local.get(RealtimeService).publish(channel, event)

		const { realtime: outbox } = local
			.get<NotificationSenderRuntime>(NOTIFICATIONS_RUNTIME)
			.stores()

		expect(outbox).toBeInstanceOf(MemoryNotificationRealtimePublisher)
		expect((outbox as MemoryNotificationRealtimePublisher).published).toEqual([
			{
				channel,
				event,
			},
		])
		expect(fetchMock).toHaveBeenCalledOnce()
	})

	it('says what is missing: a publisher on send, the configuration on boot', async () => {
		const app = await boot([
			NotificationsSenderModule.forRoot({
				topics: fixtureTopicList,
			}),
		])

		expect(() => app.get(NotificationService).send(stayReceived, stay)).toThrow(
			NotificationPublisherMissingError,
		)
		await expect(
			boot([
				NotificationsSenderModule.forRoot(() => ({
					topics: [],
				})),
			]),
		).rejects.toThrow('requires ConfigModule')
	})

	it('does not share an app with the full module: one would replace the other’s topics', async () => {
		await expect(
			boot([
				AppModule,
				NotificationsSenderModule.forRoot({
					topics: [],
				}),
				NotificationsModule.forRoot({
					recipients: class {} as new () => NotificationRecipientsPort,
					topics: [],
				}),
			]),
		).rejects.toThrow('registered 2 times')
	})
})
