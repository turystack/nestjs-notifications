import { Module } from '@nestjs/common'
import { encodePayload } from '@turystack/nestjs-events'
import {
	Handler,
	Serverless,
	WorkersModule,
} from '@turystack/nestjs-events/workers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
	type NotificationRequest,
	NotificationRequested,
} from '@/notification.event.js'
import { NotificationHandler } from '@/notification.handler.js'
import {
	ana,
	fixtureDirectory,
	fixtureTopicList,
	stayReceived,
} from '@/notifications.fixture.js'
import { createNotificationsTestingModule } from '@/testing.js'

/**
 * One SQS record as the bus rule delivers it: the EventBridge envelope, its
 * `detail` being the publisher's superjson-serialized turystack envelope.
 */
function sqsRecord(messageId: string, request: NotificationRequest) {
	return {
		attributes: {
			ApproximateReceiveCount: '1',
		},
		body: JSON.stringify({
			// Built by nestjs-events itself, so it follows the next envelope version.
			detail: JSON.parse(encodePayload(request, `corr-${messageId}`)),
			'detail-type': NotificationRequested.name,
			source: 'acme',
		}),
		eventSource: 'aws:sqs',
		messageId,
	}
}

function stayRequest(
	overrides: Partial<NotificationRequest> = {},
): NotificationRequest {
	return {
		identifier: 'cst_1',
		payload: {
			custody_stay_id: 'cst_1',
			gear_name: 'Bike 12m',
		},
		recipients: {
			contacts: [],
			kind: 'people',
			user_ids: [
				ana.user_id,
			],
		},
		topic: stayReceived.id,
		workspace_id: null,
		...overrides,
	}
}

describe('NotificationHandler in a nestjs-events worker', () => {
	const previousBus = process.env.EVENT_BUS_NAME

	beforeAll(() => {
		process.env.EVENT_BUS_NAME = 'test-acme-events'
	})

	afterAll(() => {
		process.env.EVENT_BUS_NAME = previousBus
	})

	it('processes each record; a bad one is reported for redelivery', async () => {
		const notifications = createNotificationsTestingModule({
			recipients: fixtureDirectory,
			topics: fixtureTopicList,
		})

		// What the app writes: one line, plus its queue settings.
		@Handler(
			'eventbridge-sqs',
			{
				event: NotificationRequested,
			},
			{
				queue: {
					maxReceive: 4,
				},
			},
		)
		class SendNotificationHandler extends NotificationHandler {}

		@Module({
			imports: [
				WorkersModule.register({
					adapter: 'aws',
					project: 'acme',
				}),
				notifications.module,
			],
			providers: [
				SendNotificationHandler,
			],
		})
		class HandlerModule {}

		const lambda = Serverless.create(HandlerModule)
		const response = await lambda(
			{
				Records: [
					sqsRecord('m-1', stayRequest()),
					sqsRecord(
						'm-2',
						stayRequest({
							identifier: 'cst_2',
							topic: 'custody.unknown',
						}),
					),
				],
			},
			{},
		)

		expect(notifications.stores.inbox.records).toHaveLength(1)
		expect(notifications.emails).toEqual([
			expect.objectContaining({
				template: 'custody.stay_received',
				to: [
					'ana@acme.com',
				],
			}),
		])
		expect(response).toEqual({
			batchItemFailures: [
				{
					itemIdentifier: 'm-2',
				},
			],
		})
	})
})
