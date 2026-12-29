import {
	type ContractRoute,
	defineRoute,
} from '@turystack/nestjs-server/contract'

import {
	checkExamples,
	withExamples,
} from '@/contract/notification.examples.js'
import {
	contractPathOf,
	NOTIFICATION_ROUTES,
	type NotificationAudiencePlan,
	type NotificationRouteDefinition,
	type NotificationRoutesOptions,
	planNotificationRoutes,
} from '@/contract/notification.routes.js'

function routeOf(
	plan: NotificationAudiencePlan,
	route: NotificationRouteDefinition,
): ContractRoute {
	// The schemas are the project's zod; `defineRoute` reads them as its own.
	const define = defineRoute as (
		input: Record<string, unknown>,
	) => ContractRoute

	return define({
		audience: plan.audience,
		...(route.body !== undefined && {
			body: route.body,
		}),
		...(route.can && {
			can: route.can,
		}),
		description: route.description,
		exceptions: [
			...route.exceptions,
		],
		...(route.impact && {
			impact: route.impact,
		}),
		kind: route.kind,
		method: route.method,
		operationId: route.operationId,
		path: contractPathOf(route),
		...(route.pathParameters !== undefined && {
			pathParameters: route.pathParameters,
		}),
		...(route.query !== undefined && {
			query: route.query,
		}),
		...(route.operationId ===
			NOTIFICATION_ROUTES.dismissNotification.operationId && {
			removes: true,
		}),
		response: route.response,
		status: route.status,
		summary: route.summary,
		tag: route.tag,
		version: plan.version,
	})
}

/**
 * The notification routes as a project's contract declares them, audience
 * by audience — the same plan `NotificationRoutesModule.register` serves,
 * so the contract and the API cannot disagree. Spread them into
 * `defineContract({ routes: [...notificationRoutes({ audiences }), …] })`.
 *
 * Per audience, the routes its `permissions` name, each behind its own
 * permission:
 *
 * - `listNotifications` — `GET notifications` (paged);
 *   `countNotifications` — `GET notifications/counts`;
 *   `markNotificationRead`, `markNotificationUnread`,
 *   `dismissNotification`, `unarchiveNotification` —
 *   `POST notifications/{notification_id}:mark-read`, `:mark-unread`,
 *   `:dismiss`, `:unarchive` (each answers the notification);
 *   `markAllNotificationsRead` — `POST notifications:mark-all-read`
 *   (answers the counts);
 * - `listNotificationPreferences` — `GET notification-preferences`;
 *   `updateNotificationPreferences` — `PATCH notification-preferences`
 *   (answers every switch);
 * - `registerNotificationPushDevice` — `POST notification-push-devices`
 *   (201); `revokeNotificationPushDevice` —
 *   `POST notification-push-devices/{push_device_id}:revoke`;
 * - `listNotificationAlerts` — `GET notification-alerts` (paged).
 *
 * Mocks, derived from the route's `kind`: `default` built from the field
 * examples — with `topics`, the preferences show every category of the
 * audience, and its `example` names the notification and the alert —, `denied` (403), on the list `empty`, and one per
 * declared error (`notification_not_found`…).
 *
 * @throws as `planNotificationRoutes` does.
 */
export function notificationRoutes<Permission extends string = string>(
	options: NotificationRoutesOptions<Permission>,
): ContractRoute[] {
	checkExamples(options)

	return planNotificationRoutes(options).flatMap((plan) =>
		withExamples(
			plan.routes.map((route) => routeOf(plan, route)),
			plan,
			options.topics,
		),
	)
}
