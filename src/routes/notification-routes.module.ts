import { type DynamicModule, Module } from '@nestjs/common'

import {
	type NotificationRoutesOptions,
	planNotificationRoutes,
} from '@/contract/notification.routes.js'
import { createNotificationAudienceController } from '@/routes/notification.controller.js'

/**
 * Serves the notification routes, one controller per audience, with the
 * plan `notificationRoutes` declares in the contract — the two cannot
 * disagree. Import it in the API beside `NotificationsModule.forRoot` and
 * `AccessModule`; the handlers act through `NotificationInboxService`,
 * `NotificationPreferenceService` and `NotificationPushDeviceService`.
 *
 * @example
 * ```ts
 * NotificationRoutesModule.register({
 *   audiences: {
 *     member: {
 *       organization: 'query',
 *       permissions: {
 *         listNotifications: 'customer:notification.read',
 *         countNotifications: 'customer:notification.read',
 *         markNotificationRead: 'customer:notification.update',
 *       },
 *     },
 *   },
 *   },
 * })
 * ```
 *
 * @throws as `planNotificationRoutes` does.
 */
@Module({})
export class NotificationRoutesModule {
	static register<Permission extends string = string>(
		options: NotificationRoutesOptions<Permission>,
	): DynamicModule {
		return {
			controllers: planNotificationRoutes(options).map((plan) =>
				createNotificationAudienceController(plan),
			),
			module: NotificationRoutesModule,
		}
	}
}
