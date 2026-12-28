import 'reflect-metadata'

import { Global, Inject, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { PublisherService } from '@turystack/nestjs-events/publisher'
import { PublisherTestingModule } from '@turystack/nestjs-events/testing'
import {
	Handler,
	Serverless,
	WorkersModule,
} from '@turystack/nestjs-events/workers'
import { LoggerService } from '@turystack/nestjs-logger'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { NOTIFICATION_REALTIME_PUBLISHER } from '@/notifications.constants.js'
import { NotificationsModule } from '@/notifications.module.js'
import { NotificationsSenderModule } from '@/notifications-sender.module.js'

import { RealtimeService } from '@/realtime/realtime.service.js'
import type { NotificationRecipientsPort } from '@/recipients/recipients.types.js'

const publish = vi.fn<() => Promise<void>>()
const room = '/chat/conversation/cnv-1'
const event = {
	type: 'message.created',
}

@Global()
@Module({
	exports: [
		NOTIFICATION_REALTIME_PUBLISHER,
	],
	providers: [
		{
			provide: NOTIFICATION_REALTIME_PUBLISHER,
			useValue: {
				name: 'appsync',
				publish,
			},
		},
	],
})
class RealtimePublisherModule {}

@Handler(
	'schedule',
	{
		deduplication: {
			disabled: 'a test invokes it once',
		},
	},
	{
		trigger: {
			schedule: 'rate(1 hour)',
		},
	},
)
class RoomHandler {
	constructor(
		@Inject(RealtimeService) private readonly realtimeService: RealtimeService,
	) {}

	async execute() {
		this.realtimeService.publish(room, event)
	}
}

@Module({
	imports: [
		RealtimePublisherModule,
		WorkersModule.register({
			adapter: 'aws',
			project: 'platform',
		}),
		NotificationsSenderModule.forRoot({
			topics: [],
		}),
	],
	providers: [
		RoomHandler,
	],
})
class WorkerModule {}

const scheduled = {
	detail: {},
	'detail-type': 'Scheduled Event',
	id: 'eb-1',
	source: 'aws.scheduler',
}

/** Whether `work` is still waiting once everything else had its turn. */
async function isWaiting(work: Promise<unknown>): Promise<boolean> {
	const waiting = Symbol('waiting')
	const turn = new Promise((resolve) => setTimeout(resolve, 20, waiting))

	return (
		(await Promise.race([
			work,
			turn,
		])) === waiting
	)
}

beforeEach(() => {
	vi.stubEnv('EVENT_BUS_NAME', 'dev-platform-events')
	publish.mockReset()
})

afterEach(() => {
	vi.unstubAllEnvs()
	vi.restoreAllMocks()
})

describe('a realtime send on Lambda', () => {
	it('holds the worker until it leaves', async () => {
		let leave = () => {}
		publish.mockReturnValue(
			new Promise((resolve) => {
				leave = resolve
			}),
		)

		const invocation = Serverless.create(WorkerModule)(scheduled, {})

		await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce())
		expect(await isWaiting(invocation)).toBe(true)

		leave()
		await expect(invocation).resolves.toBeUndefined()
	})

	it('is logged when it fails, and the worker still succeeds', async () => {
		const error = vi.spyOn(LoggerService.prototype, 'error')
		publish.mockImplementation(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20))
			throw new Error('refused')
		})

		await expect(
			Serverless.create(WorkerModule)(scheduled, {}),
		).resolves.toBeUndefined()
		expect(error).toHaveBeenCalledExactlyOnceWith('realtime publish failed', {
			cause: 'Error',
			channel: room,
			publisher: 'appsync',
			type: 'message.created',
		})
	})

	it('holds the flush the HTTP function waits for', async () => {
		let leave = () => {}
		publish.mockReturnValue(
			new Promise((resolve) => {
				leave = resolve
			}),
		)

		const app = await Test.createTestingModule({
			imports: [
				RealtimePublisherModule,
				PublisherTestingModule.register({
					project: 'platform',
				}),
				NotificationsModule.forRoot({
					recipients: class {} as new () => NotificationRecipientsPort,
					topics: [],
				}),
			],
		}).compile()

		app.get(RealtimeService).publish(room, event)

		const flushed = app.get(PublisherService).flush()

		expect(await isWaiting(flushed)).toBe(true)

		leave()
		await flushed
		await app.close()
	})
})
