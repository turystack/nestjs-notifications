import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common'

import type { NotificationRequest } from '@/notification.event.js'
import { NotificationPipeline } from '@/notification.pipeline.js'

/** What the worker asks of the pipeline: its whole public surface. */
type HandlerPipeline = Pick<
	NotificationPipeline,
	'assertRecipientGroups' | 'process'
>

/**
 * The notification worker's body. The lib ships it undecorated: a
 * `@Handler` here would register a lambda in every process that imports the
 * lib. The workers app declares the lambda in one line, choosing its queue
 * and function settings:
 *
 * ```ts
 * // apps/workers/src/notifications/send-notification.handler.ts
 * @Handler('eventbridge-sqs', { event: NotificationRequested }, { queue: { maxReceive: 4 } })
 * class SendNotificationHandler extends NotificationHandler {}
 * ```
 *
 * `execute` resolves the recipients, applies their preferences, records the
 * inbox and delivers every channel, each delivery once by its key. A failed
 * delivery throws after the others ran, so the record is retried — what
 * went is skipped then — and lands in the handler's DLQ after `maxReceive`.
 *
 * Its process is the one that resolves recipient groups, so its boot fails
 * when a topic sends to a group whose resolver no module registers — here,
 * and not in the processes that only `send`.
 */
@Injectable()
export abstract class NotificationHandler implements OnApplicationBootstrap {
	constructor(
		@Inject(NotificationPipeline)
		protected readonly notificationPipeline: HandlerPipeline,
	) {}

	onApplicationBootstrap(): void {
		this.notificationPipeline.assertRecipientGroups()
	}

	async execute(request: NotificationRequest): Promise<void> {
		await this.notificationPipeline.process(request)
	}
}
