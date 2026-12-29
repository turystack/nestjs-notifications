import type {
	ContractRoute,
	MockContext,
} from '@turystack/nestjs-server/contract'

import type {
	NotificationAudiencePlan,
	NotificationRoutesOptions,
} from '@/contract/notification.routes.js'
import {
	type NotificationPreferenceEntry,
	notificationPreferenceAlways,
	notificationPreferenceCatalog,
} from '@/preference/preference.resolve.js'
import type { AnyTopic } from '@/topic/topic.define.js'

type Mocks = Record<string, unknown>

/** What the reads of one audience show in the Design. See `NotificationAudienceRoutesOptions.example`. */
export type NotificationExample = {
	/** Fields of the alert the list shows: `id`, `category`, `variables`… */
	alert?: Readonly<Record<string, unknown>>
	/** Fields of the notification every read shows: `topic`, `category`, `payload`… */
	notification?: Readonly<Record<string, unknown>>
}

const NOTIFICATION_READS: ReadonlySet<string> = new Set([
	'dismissNotification',
	'listNotifications',
	'markNotificationRead',
	'markNotificationUnread',
	'unarchiveNotification',
])

/**
 * The preferences with every category and every topic always sent, off the
 * audience's real topics: a mock built from the field examples has one switch.
 * A change is added to the ones before it, for the app sends only what changed.
 */
function preferenceMocks(topics: readonly AnyTopic[]) {
	const always = notificationPreferenceAlways(topics)
	const catalog = notificationPreferenceCatalog(topics)
	let chosen = catalog

	return {
		listNotificationPreferences: {
			always,
			preferences: catalog,
		},
		updateNotificationPreferences: ({ body }: MockContext<unknown>) => {
			const request = body as {
				preferences: NotificationPreferenceEntry[]
			}

			chosen = chosen.map(
				(preference) =>
					request.preferences.find(
						(choice) =>
							choice.category === preference.category &&
							choice.channel === preference.channel,
					) ?? preference,
			)
			// The Design keeps the body's fields as the read's new state: without
			// the whole list here, the next read would answer the changed switch
			// alone.
			request.preferences = chosen

			return {
				always,
				preferences: chosen,
			}
		},
	}
}

/** The `default` a route derived, with the example's fields over each record of it. */
function shownWith(answer: unknown, example: object): unknown {
	const page = answer as {
		data?: object[]
	}

	return Array.isArray(page.data)
		? {
				...page,
				data: page.data.map((record) => ({
					...record,
					...example,
				})),
			}
		: {
				...page,
				...example,
			}
}

/**
 * An audience's routes with the examples the field examples alone cannot give:
 * the preferences off its real topics, and the notification and the alert its
 * `example` names.
 */
export function withExamples(
	routes: readonly ContractRoute[],
	plan: NotificationAudiencePlan,
	topics: readonly AnyTopic[] | undefined,
): ContractRoute[] {
	const preferences: Mocks = topics
		? preferenceMocks(
				topics.filter((topic) => plan.topicCategories?.has(topic.id)),
			)
		: {}
	const { alert, notification } = plan.example ?? {}

	return routes.map((route) => {
		const example = NOTIFICATION_READS.has(route.operationId)
			? notification
			: route.operationId === 'listNotificationAlerts'
				? alert
				: undefined
		const shown =
			preferences[route.operationId] ??
			(example && shownWith(route.mocks.default, example))

		return shown === undefined
			? route
			: {
					...route,
					mocks: {
						...route.mocks,
						default: shown as ContractRoute['mocks'][string],
					},
				}
	})
}

type Parsed = {
	safeParse: (value: unknown) => {
		success: boolean
	}
}

/**
 * Refuses an example the API could never answer: a payload its topic refuses,
 * variables its alert refuses, or either without naming which.
 */
export function checkExamples(options: NotificationRoutesOptions): void {
	const alerts = (options.alertSources ?? []).flatMap((source) => source.alerts)

	for (const [audience, { example }] of Object.entries(options.audiences)) {
		const { alert, notification } = example ?? {}
		const checked: [
			string,
			Parsed | undefined,
			unknown,
		][] = [
			...(notification?.payload !== undefined
				? ([
						[
							`topic "${notification.topic}"`,
							options.topics?.find((topic) => topic.id === notification.topic)
								?.payload,
							notification.payload,
						],
					] as [
						string,
						Parsed | undefined,
						unknown,
					][])
				: []),
			...(alert?.variables !== undefined
				? ([
						[
							`alert "${alert.id}"`,
							alerts.find(
								(candidate) =>
									candidate.id === alert.id &&
									candidate.audiences.includes(audience),
							)?.variables,
							alert.variables,
						],
					] as [
						string,
						Parsed | undefined,
						unknown,
					][])
				: []),
		]

		for (const [name, schema, value] of checked) {
			if (!schema?.safeParse(value).success) {
				throw new Error(
					`[notifications] the example of "${audience}" is no answer of the ${name}`,
				)
			}
		}
	}
}
