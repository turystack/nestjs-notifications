import {
	type AnyNotificationAlert,
	isNotificationAlertSource,
	type NotificationAlertSource,
} from '@/alert/alert.define.js'

/** The alert sources of an app — what `forRoot({ alertSources })` builds at boot. */
export type NotificationAlertRegistry = {
	/** The registered alert that serves that id to that app. */
	alert(id: string, audience: string): AnyNotificationAlert | undefined
	/** Every registered alert, sorted by id, then by its first app. */
	alerts(): readonly AnyNotificationAlert[]
	/** Every source, in registration order. */
	sources(): readonly NotificationAlertSource[]
}

/** The key of an id as one app reads it: an id is unique per app. */
function servedKey(audience: string, id: string): string {
	return `${audience} ${id}`
}

/**
 * Indexes the sources and their alerts. An id is unique **per app**: the
 * team's `billing.subscription_past_due` (console, management) and the
 * person's (member) are two definitions — their variables differ — of one
 * id.
 *
 * @throws {Error} when an entry is no source, two sources share an id,
 * two different alerts serve one id to the same app, or an alert sits in
 * two sources — an alert belongs to exactly one source.
 */
export function createAlertRegistry(
	entries: readonly NotificationAlertSource[] = [],
): NotificationAlertRegistry {
	const served = new Map<string, AnyNotificationAlert>()
	const sourceOf = new Map<AnyNotificationAlert, string>()
	const sources: NotificationAlertSource[] = []
	const sourceIds = new Set<string>()

	for (const entry of entries) {
		if (!isNotificationAlertSource(entry)) {
			throw new Error(
				'[NotificationsModule] an alert source was not declared with defineNotificationAlertSource',
			)
		}

		// The same source listed twice is one source.
		if (sources.includes(entry)) {
			continue
		}

		if (sourceIds.has(entry.id)) {
			throw new Error(
				`[NotificationsModule] two alert sources are named '${entry.id}'`,
			)
		}

		for (const alert of entry.alerts) {
			const other = sourceOf.get(alert)

			if (other !== undefined) {
				throw new Error(
					`[NotificationsModule] alert '${alert.id}' sits in two sources, '${other}' and '${entry.id}' — an alert belongs to one`,
				)
			}

			for (const audience of alert.audiences) {
				const key = servedKey(audience, alert.id)

				if (served.has(key)) {
					throw new Error(
						`[NotificationsModule] two alerts serve the id '${alert.id}' to '${audience}' — an id is unique per audience`,
					)
				}

				served.set(key, alert)
			}

			sourceOf.set(alert, entry.id)
		}

		sourceIds.add(entry.id)
		sources.push(entry)
	}

	const sorted = [
		...sourceOf.keys(),
	].sort(
		(left, right) =>
			left.id.localeCompare(right.id) ||
			String(left.audiences[0]).localeCompare(String(right.audiences[0])),
	)

	return {
		alert: (id, audience) => served.get(servedKey(audience, id)),
		alerts: () => sorted,
		sources: () => sources,
	}
}
