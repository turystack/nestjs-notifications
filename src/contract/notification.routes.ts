import type { ContractRoute } from '@turystack/nestjs-server/contract'

import {
	NotificationNotFoundError,
	NotificationPreferenceInvalidError,
	NotificationPushDeviceNotFoundError,
} from '@/notifications.errors.js'

import type { NotificationAlertSource } from '@/alert/alert.define.js'
import type { NotificationExample } from '@/contract/notification.examples.js'
import {
	idEnumOf,
	NotificationAlertPageSchema,
	NotificationAlertQuerySchema,
	NotificationCountsQuerySchema,
	NotificationCountsSchema,
	NotificationOrganizationCountsQuerySchema,
	NotificationOrganizationQuerySchema,
	NotificationPageSchema,
	NotificationPathSchema,
	NotificationPreferencesBodySchema,
	NotificationPreferencesSchema,
	NotificationPushDeviceBodySchema,
	NotificationPushDevicePathSchema,
	NotificationPushDeviceSchema,
	NotificationQuerySchema,
	NotificationSchema,
	NotificationScopeQuerySchema,
	querySchemasOf,
	vocabularySchemasOf,
} from '@/contract/notification.schemas.js'
import { type AnyTopic, isRealtimeOnlyTopic } from '@/topic/topic.define.js'

/**
 * Where an audience's organization comes from:
 *
 * - `'session'` — the session's (`AccessProfile.organization_id`, the
 *   organization the person signed in to; a session without one is
 *   refused by the access module's `requireOrganization`). The inbox lists,
 *   counts and marks that organization's rows and those of none; a row of
 *   another organization answers 404; the switches are that
 *   organization's; the alerts are computed for it. A console's, a
 *   management app's.
 * - `'query'` — `?organization_id=` on the list, the counts and
 *   mark-all-read, optional: a person who reads several organizations'
 *   notifications (a member) may filter by one. The switches are the
 *   person's own, and the alerts the person's own.
 *
 * Unset: no organization — every row of the person, their own switches,
 * their own alerts.
 */
export type NotificationOrganizationSource = 'query' | 'session'

/**
 * The `subject:action` key a person must hold for each route, by operation
 * id. The project decides each one; a route left out is not served.
 * `Permission` narrows the keys to the project's own union
 * (`NotificationRoutePermissions<PermissionKey>`).
 */
export type NotificationRoutePermissions<Permission extends string = string> =
	Partial<Record<NotificationOperationId, Permission>>

/** One audience's routes. */
export type NotificationAudienceRoutesOptions<
	Permission extends string = string,
> = {
	/**
	 * The routes served and the permission of each — see
	 * {@link NotificationRoutePermissions}.
	 */
	permissions: NotificationRoutePermissions<Permission>
	/**
	 * Whose notifications and switches the audience shows: the topics'
	 * `audience` (and those of every app). Default: the audience's own name;
	 * `null`, every topic.
	 */
	topicAudience?: string | null
	/** The URI version, `/api/v{version}`. Default 1. */
	version?: number
	/** Where the organization comes from — see {@link NotificationOrganizationSource}. Unset, none. */
	organization?: NotificationOrganizationSource
	/**
	 * What the audience's reads show in the Design, over what the field
	 * examples give: `{ notification: { topic, category, payload } }`. A payload
	 * the topic refuses, or variables the alert refuses, fails the contract.
	 */
	example?: NotificationExample
}

/** The routes per audience, as `notificationRoutes` and `NotificationRoutesModule` take them. */
export type NotificationRoutesOptions<Permission extends string = string> = {
	/**
	 * The sources `NotificationsModule.forRoot({ alertSources })` takes: each
	 * audience's document then closes an alert's `id` to the alerts that
	 * audience shows (`NotificationAlertId`). Unset, an open string.
	 */
	alertSources?: readonly NotificationAlertSource[]
	audiences: Readonly<
		Record<string, NotificationAudienceRoutesOptions<Permission>>
	>
	/**
	 * The topics `NotificationsModule.forRoot({ topics })` takes: each
	 * audience's document then closes `topic` and `category` to those of its
	 * `topicAudience` and of every app (`NotificationTopic`,
	 * `NotificationCategory`), so an app that translates them misses none;
	 * the `category` filter takes the same ones, by the topic's category of
	 * today.
	 * The inbox then answers those topics only: a row of a topic that left
	 * the list is neither listed nor counted. Unset, open strings and every
	 * row.
	 */
	topics?: readonly AnyTopic[]
}

/**
 * What both the controller's `@Route` and the contract's `defineRoute` say
 * of one route. The schemas are typed loosely: they are zod's of the
 * project, handed to `defineRoute` and `@Route` as they are.
 */
export type NotificationRouteDefinition = {
	action?: string
	body?: unknown
	can?: 'none'
	description: string
	exceptions: NonNullable<ContractRoute['exceptions']>
	impact?: 'none'
	kind: 'action' | 'create' | 'list' | 'read' | 'update'
	method: 'GET' | 'PATCH' | 'POST'
	operationId: string
	/** The resource path, `{name}` for a parameter. */
	path: string
	pathParameters?: unknown
	query?: unknown
	response: unknown
	status: 200 | 201
	summary: string
	tag: string
}

const NOTIFICATION_ITEM = 'notifications/{notification_id}'
const PUSH_DEVICE_ITEM = 'notification-push-devices/{push_device_id}'

/** The operations, by id. */
export type NotificationOperationId =
	| 'countNotifications'
	| 'dismissNotification'
	| 'listNotificationAlerts'
	| 'listNotificationPreferences'
	| 'listNotifications'
	| 'markAllNotificationsRead'
	| 'markNotificationRead'
	| 'markNotificationUnread'
	| 'registerNotificationPushDevice'
	| 'revokeNotificationPushDevice'
	| 'unarchiveNotification'
	| 'updateNotificationPreferences'

/** Every route, by operation id. */
export const NOTIFICATION_ROUTES: Readonly<
	Record<NotificationOperationId, NotificationRouteDefinition>
> = {
	countNotifications: {
		description:
			'Counts the notifications not dismissed, or the dismissed, and the unread.',
		exceptions: [],
		kind: 'read',
		method: 'GET',
		operationId: 'countNotifications',
		path: 'notifications/counts',
		query: NotificationCountsQuerySchema,
		response: NotificationCountsSchema,
		status: 200,
		summary: 'Count Notifications',
		tag: 'Notification',
	},
	dismissNotification: {
		action: 'dismiss',
		can: 'none',
		description: 'Hides a notification from the inbox without deleting it.',
		exceptions: [
			NotificationNotFoundError,
		],
		impact: 'none',
		kind: 'action',
		method: 'POST',
		operationId: 'dismissNotification',
		path: NOTIFICATION_ITEM,
		pathParameters: NotificationPathSchema,
		response: NotificationSchema,
		status: 200,
		summary: 'Dismiss Notification',
		tag: 'Notification',
	},
	listNotificationAlerts: {
		description: 'Lists the open alerts, critical first, then the oldest.',
		exceptions: [],
		kind: 'list',
		method: 'GET',
		operationId: 'listNotificationAlerts',
		path: 'notification-alerts',
		query: NotificationAlertQuerySchema,
		response: NotificationAlertPageSchema,
		status: 200,
		summary: 'List Notification Alerts',
		tag: 'NotificationAlert',
	},
	listNotificationPreferences: {
		description:
			'Lists the preferences, one per category and channel, and the topics always sent.',
		exceptions: [],
		kind: 'read',
		method: 'GET',
		operationId: 'listNotificationPreferences',
		path: 'notification-preferences',
		response: NotificationPreferencesSchema,
		status: 200,
		summary: 'List Notification Preferences',
		tag: 'NotificationPreference',
	},
	listNotifications: {
		description: 'Lists the notifications, newest first.',
		exceptions: [],
		kind: 'list',
		method: 'GET',
		operationId: 'listNotifications',
		path: 'notifications',
		query: NotificationQuerySchema,
		response: NotificationPageSchema,
		status: 200,
		summary: 'List Notifications',
		tag: 'Notification',
	},
	markAllNotificationsRead: {
		action: 'mark-all-read',
		description: 'Marks every unread notification read.',
		exceptions: [],
		impact: 'none',
		kind: 'action',
		method: 'POST',
		operationId: 'markAllNotificationsRead',
		path: 'notifications',
		response: NotificationCountsSchema,
		status: 200,
		summary: 'Mark All Notifications Read',
		tag: 'Notification',
	},
	markNotificationRead: {
		action: 'mark-read',
		can: 'none',
		description: 'Marks a notification read.',
		exceptions: [
			NotificationNotFoundError,
		],
		impact: 'none',
		kind: 'action',
		method: 'POST',
		operationId: 'markNotificationRead',
		path: NOTIFICATION_ITEM,
		pathParameters: NotificationPathSchema,
		response: NotificationSchema,
		status: 200,
		summary: 'Mark Notification Read',
		tag: 'Notification',
	},
	markNotificationUnread: {
		action: 'mark-unread',
		can: 'none',
		description: 'Marks a notification unread again.',
		exceptions: [
			NotificationNotFoundError,
		],
		impact: 'none',
		kind: 'action',
		method: 'POST',
		operationId: 'markNotificationUnread',
		path: NOTIFICATION_ITEM,
		pathParameters: NotificationPathSchema,
		response: NotificationSchema,
		status: 200,
		summary: 'Mark Notification Unread',
		tag: 'Notification',
	},
	registerNotificationPushDevice: {
		body: NotificationPushDeviceBodySchema,
		description: 'Registers the app’s push token.',
		exceptions: [],
		kind: 'create',
		method: 'POST',
		operationId: 'registerNotificationPushDevice',
		path: 'notification-push-devices',
		response: NotificationPushDeviceSchema,
		status: 201,
		summary: 'Register Push Device',
		tag: 'NotificationPushDevice',
	},
	revokeNotificationPushDevice: {
		action: 'revoke',
		can: 'none',
		description: 'Stops push to a device, as on sign-out.',
		exceptions: [
			NotificationPushDeviceNotFoundError,
		],
		impact: 'none',
		kind: 'action',
		method: 'POST',
		operationId: 'revokeNotificationPushDevice',
		path: PUSH_DEVICE_ITEM,
		pathParameters: NotificationPushDevicePathSchema,
		response: NotificationPushDeviceSchema,
		status: 200,
		summary: 'Revoke Push Device',
		tag: 'NotificationPushDevice',
	},
	unarchiveNotification: {
		action: 'unarchive',
		can: 'none',
		description: 'Brings a dismissed notification back to the inbox.',
		exceptions: [
			NotificationNotFoundError,
		],
		impact: 'none',
		kind: 'action',
		method: 'POST',
		operationId: 'unarchiveNotification',
		path: NOTIFICATION_ITEM,
		pathParameters: NotificationPathSchema,
		response: NotificationSchema,
		status: 200,
		summary: 'Unarchive Notification',
		tag: 'Notification',
	},
	updateNotificationPreferences: {
		body: NotificationPreferencesBodySchema,
		description: 'Turns preferences on or off and returns them all.',
		exceptions: [
			NotificationPreferenceInvalidError,
		],
		kind: 'update',
		method: 'PATCH',
		operationId: 'updateNotificationPreferences',
		path: 'notification-preferences',
		response: NotificationPreferencesSchema,
		status: 200,
		summary: 'Update Notification Preferences',
		tag: 'NotificationPreference',
	},
}

/** The path as the browser calls it: `notifications/{notification_id}:mark-read`. */
export function contractPathOf(route: NotificationRouteDefinition): string {
	return route.action ? `${route.path}:${route.action}` : route.path
}

/**
 * The path as `@Route` takes it: `:name` for a parameter, `::verb` for a
 * custom method (`notifications/:notification_id::mark-read`).
 */
export function controllerPathOf(route: NotificationRouteDefinition): string {
	const path = route.path.replace(/\{(\w+)\}/g, ':$1')

	return route.action ? `${path}::${route.action}` : path
}

/**
 * The routes that take `?organization_id=` when the organization comes
 * from the query: the list, the counts and mark-all-read.
 */
const ORGANIZATION_QUERIES: Partial<Record<NotificationOperationId, unknown>> =
	{
		countNotifications: NotificationOrganizationCountsQuerySchema,
		listNotifications: NotificationOrganizationQuerySchema,
		markAllNotificationsRead: NotificationScopeQuerySchema,
	}

function withOrganizationQuery(
	route: NotificationRouteDefinition,
	organization: NotificationOrganizationSource | null,
): NotificationRouteDefinition {
	const query =
		ORGANIZATION_QUERIES[route.operationId as NotificationOperationId]

	return organization === 'query' && query !== undefined
		? {
				...route,
				query,
			}
		: route
}

/**
 * The topics one app shows, by id, each with its category: those of its
 * audience and of every app. A realtime-only topic is in no inbox and no
 * preference, so no response ever names it.
 */
function topicCategoriesOf(
	topics: readonly AnyTopic[],
	topicAudience: string | null,
): ReadonlyMap<string, string> {
	return new Map(
		topics
			.filter(
				(topic) =>
					!isRealtimeOnlyTopic(topic) &&
					(topicAudience === null ||
						topic.audience === null ||
						topic.audience === topicAudience),
			)
			.map((topic) => [
				topic.id,
				topic.category,
			]),
	)
}

const sortedOf = (values: Iterable<string>): string[] =>
	[
		...new Set(values),
	].sort()

/** The routes with the app's own topics, categories and alerts in their schemas. */
function withVocabulary(
	routes: readonly NotificationRouteDefinition[],
	topicCategories: ReadonlyMap<string, string> | null,
	alertIds: readonly string[],
): NotificationRouteDefinition[] {
	const categories = sortedOf(topicCategories?.values() ?? [])
	const queries = querySchemasOf(categories)
	const schemas = vocabularySchemasOf({
		alertId: idEnumOf(
			'NotificationAlertId',
			'Alert that computed it',
			alertIds,
		),
		category: idEnumOf(
			'NotificationCategory',
			'Preference category',
			categories,
		),
		topic: idEnumOf(
			'NotificationTopic',
			'Topic of the notification',
			sortedOf(topicCategories?.keys() ?? []),
		),
	})
	const closed = new Map<unknown, unknown>([
		...(topicCategories
			? ([
					[
						NotificationCountsQuerySchema,
						queries.counts,
					],
					[
						NotificationOrganizationCountsQuerySchema,
						queries.organizationCounts,
					],
					[
						NotificationOrganizationQuerySchema,
						queries.organizationList,
					],
					[
						NotificationQuerySchema,
						queries.list,
					],
					[
						NotificationPageSchema,
						schemas.notificationPage,
					],
					[
						NotificationPreferencesBodySchema,
						schemas.preferencesBody,
					],
					[
						NotificationPreferencesSchema,
						schemas.preferences,
					],
					[
						NotificationSchema,
						schemas.notification,
					],
				] as const)
			: []),
		...(alertIds.length > 0
			? ([
					[
						NotificationAlertPageSchema,
						schemas.alertPage,
					],
				] as const)
			: []),
	])

	return routes.map((route) => ({
		...route,
		...(route.body !== undefined && {
			body: closed.get(route.body) ?? route.body,
		}),
		...(route.query !== undefined && {
			query: closed.get(route.query) ?? route.query,
		}),
		response: closed.get(route.response) ?? route.response,
	}))
}

/**
 * The organization a request acts in, as the plan says: the session's
 * (`'session'`), the query's when given (`'query'`), or none. `undefined`
 * means "every row" to the inbox; `null`, "only the rows of none".
 */
export function notificationOrganizationOf(
	plan: Pick<NotificationAudiencePlan, 'organization'>,
	profile: {
		organization_id?: string | null
	},
	query?: {
		organization_id?: string | undefined
	},
): string | null | undefined {
	if (plan.organization === 'session') {
		return profile.organization_id ?? null
	}

	if (plan.organization === 'query') {
		return query?.organization_id
	}

	return undefined
}

/** One audience's routes, checked. */
export type NotificationAudiencePlan = {
	audience: string
	/** What its reads show in the Design. */
	example: NotificationExample | null
	/** Where the organization comes from; `null`, none. */
	organization: NotificationOrganizationSource | null
	/** The permission of each route served. */
	permissions: NotificationRoutePermissions
	/** The routes served, in `NOTIFICATION_ROUTES` order. */
	routes: readonly NotificationRouteDefinition[]
	topicAudience: string | null
	/**
	 * The topics the audience shows and the category of each, when `topics`
	 * was given; `null`, any topic.
	 */
	topicCategories: ReadonlyMap<string, string> | null
	version: number
}

const AUDIENCE = /^[a-z][a-z0-9-]*$/u
const PERMISSION = /^[^\s:]+:[^\s:]+$/u

/**
 * Which routes each audience serves, checked once for the module and the
 * contract alike, so the two never disagree. Fails on an audience no URL
 * can spell, an audience that serves no route, a route name that is no
 * notification operation, a permission that is no `subject:action` key,
 * or a version that is no positive integer.
 */
export function planNotificationRoutes<Permission extends string = string>(
	options: NotificationRoutesOptions<Permission>,
): NotificationAudiencePlan[] {
	const audiences = Object.entries(options?.audiences ?? {})

	if (audiences.length === 0) {
		throw new Error(
			'[notifications] routes name no audience — name each audience that serves them',
		)
	}

	return audiences.map(([audience, settings]) => {
		if (!AUDIENCE.test(audience)) {
			throw new Error(
				`[notifications] routes name "${audience}", which is no path segment — lowercase letters, digits and dashes`,
			)
		}

		const permissions: Record<string, unknown> =
			settings?.permissions !== null &&
			typeof settings?.permissions === 'object'
				? {
						...settings.permissions,
					}
				: {}

		if (Object.keys(permissions).length === 0) {
			throw new Error(
				`[notifications] routes.${audience}.permissions names no route — give each route served its permission`,
			)
		}

		for (const [operationId, permission] of Object.entries(permissions)) {
			if (!Object.hasOwn(NOTIFICATION_ROUTES, operationId)) {
				throw new Error(
					`[notifications] routes.${audience}.permissions names "${operationId}", which is no notification route — ${Object.keys(NOTIFICATION_ROUTES).join(', ')}`,
				)
			}

			if (typeof permission !== 'string' || !PERMISSION.test(permission)) {
				throw new Error(
					`[notifications] routes.${audience}.permissions.${operationId} is ${JSON.stringify(permission)}, which is no \`subject:action\` key`,
				)
			}
		}

		const version = settings.version ?? 1

		if (!(Number.isInteger(version) && version > 0)) {
			throw new Error(
				`[notifications] routes.${audience}.version is no positive integer`,
			)
		}

		const organization = settings.organization ?? null

		if (
			organization !== null &&
			organization !== 'query' &&
			organization !== 'session'
		) {
			throw new Error(
				`[notifications] routes.${audience}.organization is ${JSON.stringify(organization)} — 'session' or 'query'`,
			)
		}

		const topicAudience =
			settings.topicAudience === undefined ? audience : settings.topicAudience
		const topicCategories = options.topics
			? topicCategoriesOf(options.topics, topicAudience)
			: null
		const alertIds = sortedOf(
			(options.alertSources ?? [])
				.flatMap((source) => source.alerts)
				.filter((alert) => alert.audiences.includes(audience))
				.map((alert) => alert.id),
		)

		return {
			audience,
			example: settings.example ?? null,
			organization,
			permissions: permissions as NotificationRoutePermissions,
			routes: withVocabulary(
				Object.values(NOTIFICATION_ROUTES)
					.filter((route) => Object.hasOwn(permissions, route.operationId))
					.map((route) => withOrganizationQuery(route, organization)),
				topicCategories,
				alertIds,
			),
			topicAudience,
			topicCategories,
			version,
		}
	})
}
