import { Test } from '@nestjs/testing'

import { fixtureDirectory, fixtureTopicList } from '@/notifications.fixture.js'
import {
	createNotificationsTestingModule,
	type NotificationsTestingOptions,
} from '@/testing.js'

import { NotificationInboxService } from '@/inbox/notification-inbox.service.js'
import { NotificationPreferenceService } from '@/preference/notification-preference.service.js'
import { NotificationPushDeviceService } from '@/push/notification-push-device.service.js'

/** The person-side services over the in-memory stores, at a fixed clock. */
export async function servicesFixture(
	overrides: Partial<NotificationsTestingOptions> = {},
) {
	const notifications = createNotificationsTestingModule({
		recipients: fixtureDirectory,
		topics: fixtureTopicList,
		...overrides,
	})
	const app = await Test.createTestingModule({
		imports: [
			notifications.module,
		],
	}).compile()

	return {
		inbox: app.get(NotificationInboxService),
		notifications,
		preferences: app.get(NotificationPreferenceService),
		pushDevices: app.get(NotificationPushDeviceService),
	}
}
