import type { NotificationAlertSource } from '@/alert/alert.define.js'
import type { AnyTopic } from '@/topic/topic.define.js'

/** What one domain notifies about: a single export, its topics and its alerts. */
export type NotificationDomain = {
	readonly alertSources?: readonly NotificationAlertSource[]
	readonly topics?: readonly AnyTopic[]
}

/**
 * The topics and the alert sources of the domains listed, as
 * `NotificationsModule.forRoot` takes them. The API and the workers join the
 * same list, written out by the project: the library finds no domain on its
 * own, so none leaves the inbox without someone seeing it in the list.
 *
 * @throws when two domains declare one topic.
 *
 * @example
 * ```ts
 * NotificationsModule.forRoot({ ...joinNotificationDomains(domains), … })
 * ```
 */
export function joinNotificationDomains(
	domains: readonly NotificationDomain[],
): {
	alertSources: readonly NotificationAlertSource[]
	topics: readonly AnyTopic[]
} {
	const topics = domains.flatMap((domain) => domain.topics ?? [])
	const seen = new Set<string>()

	for (const { id } of topics) {
		if (seen.has(id)) {
			throw new Error(
				`[notifications] the topic "${id}" is declared twice in the domains`,
			)
		}

		seen.add(id)
	}

	return {
		alertSources: domains.flatMap((domain) => domain.alertSources ?? []),
		topics,
	}
}
