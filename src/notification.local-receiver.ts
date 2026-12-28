import {
	Inject,
	Injectable,
	type OnApplicationBootstrap,
	type OnModuleInit,
} from '@nestjs/common'

import { NotificationPipeline } from '@/notification.pipeline.js'
import { NOTIFICATIONS_RUNTIME } from '@/notifications.constants.js'
import type { NotificationsRuntime } from '@/notifications.runtime.js'

/** What the receiver asks of the pipeline. */
type ReceiverPipeline = Pick<NotificationPipeline, 'process'>

/**
 * Makes this process the consumer of `NotificationRequested` when its
 * publisher delivers in-process (a test's `PublisherTestingModule`). On a
 * bus — every running app — it does nothing: the worker reads the queue.
 *
 * Apart from `NotificationService`, which would otherwise bring the whole
 * delivery (the e-mail renderer, the transports) into every bundle that
 * only sends.
 */
@Injectable()
export class NotificationLocalReceiver
	implements OnApplicationBootstrap, OnModuleInit
{
	private _deliversLocally = false

	constructor(
		@Inject(NOTIFICATIONS_RUNTIME)
		private readonly _runtime: NotificationsRuntime,
		@Inject(NotificationPipeline)
		private readonly _notificationPipeline: ReceiverPipeline,
	) {}

	/**
	 * Fails the boot when this process delivers in-process and a topic sends
	 * to a recipient group whose resolver no module registers. A process that
	 * only sends (the API, a consumer) never resolves a group, so it needs no
	 * resolver; the worker's process is checked by `NotificationHandler`.
	 */
	onApplicationBootstrap(): void {
		if (this._deliversLocally) {
			this._runtime.assertRecipientGroups()
		}
	}

	onModuleInit(): void {
		this._deliversLocally =
			this._runtime.receiveLocally?.((request) =>
				this._notificationPipeline.process(request),
			) ?? false
	}
}
