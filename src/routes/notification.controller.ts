import { Body, Inject, Optional, SetMetadata, type Type } from '@nestjs/common'
import {
	ACCESS_OPTIONS,
	ACL_KEY,
	AccessForbiddenException,
	type AccessOptions,
	type AccessProfile,
	AccessService,
	Auth,
	AuthenticatedProfile,
} from '@turystack/nestjs-access'
import {
	Controller,
	createRequestSchema,
	Request,
	type RequestInput,
	Route,
} from '@turystack/nestjs-server'
import { resolveDateRange } from '@turystack/query-dsl'

import type { NotificationAlertItem } from '@/alert/notification-alert.service.js'
import { NotificationAlertService } from '@/alert/notification-alert.service.js'
import {
	controllerPathOf,
	type NotificationAudiencePlan,
	type NotificationOperationId,
	notificationOrganizationOf,
} from '@/contract/notification.routes.js'
import type {
	NotificationAlertListQuery,
	NotificationAlertPageResponse,
	NotificationCountsResponse,
	NotificationFilterQuery,
	NotificationListQuery,
	NotificationPageResponse,
	NotificationPreferencesBody,
	NotificationPreferencesResponse,
	NotificationPushDeviceBody,
	NotificationPushDeviceResponse,
	NotificationResponse,
	NotificationScopeQuery,
} from '@/contract/notification.schemas.js'
import {
	NotificationAlertQuerySchema,
	NotificationCountsQuerySchema,
	NotificationPathSchema,
	NotificationPushDevicePathSchema,
	NotificationQuerySchema,
	NotificationScopeQuerySchema,
} from '@/contract/notification.schemas.js'
import { admitsCategory } from '@/inbox/inbox.filter.js'
import type { NotificationInboxRecord } from '@/inbox/inbox.store.js'
import { NotificationInboxService } from '@/inbox/notification-inbox.service.js'
import { NotificationPreferenceService } from '@/preference/notification-preference.service.js'
import { NotificationPushDeviceService } from '@/push/notification-push-device.service.js'
import type { NotificationPushDevice } from '@/push/push.types.js'

const alertsRequest = createRequestSchema({
	query: NotificationAlertQuerySchema as never,
})
const notificationRequest = createRequestSchema({
	pathParameters: NotificationPathSchema as never,
})
const pushDeviceRequest = createRequestSchema({
	pathParameters: NotificationPushDevicePathSchema as never,
})

/**
 * A row as the routes answer it: everything but its internal key. With the
 * audience's topics known, the category is the topic's of today — a topic
 * moved to another category takes its old rows along, and the response never
 * names a category the document does not.
 */
export function notificationResponseOf(
	record: NotificationInboxRecord,
	topicCategories?: ReadonlyMap<string, string> | null,
): NotificationResponse {
	return {
		actor_user_id: record.actor_user_id,
		audience: record.audience,
		category: topicCategories?.get(record.topic) ?? record.category,
		created_at: record.created_at,
		dismissed_at: record.dismissed_at,
		notification_id: record.notification_id,
		organization_id: record.organization_id,
		payload: {
			...record.payload,
		},
		read_at: record.read_at,
		topic: record.topic,
		workspace_id: record.workspace_id,
	}
}

/** A device as the routes answer it: never its token, never its owner. */
export function pushDeviceResponseOf(
	device: NotificationPushDevice,
): NotificationPushDeviceResponse {
	return {
		created_at: device.created_at,
		invalidated_at: device.invalidated_at,
		platform: device.platform,
		push_device_id: device.push_device_id,
		revoked_at: device.revoked_at,
	}
}

/** An alert as the route answers it. */
export function alertResponseOf(item: NotificationAlertItem) {
	return {
		action: item.action
			? {
					...item.action,
				}
			: null,
		alert_id: item.alert_id,
		category: item.category,
		id: item.id,
		level: item.level,
		since: item.since,
		variables: {
			...item.variables,
		},
	}
}

/** A page of `{ data, meta }` cut from a list computed whole. */
function pageOf<Item>(
	items: readonly Item[],
	pagination: {
		limit: number
		page: number
	},
) {
	const { limit, page } = pagination
	const start = (page - 1) * limit

	return {
		data: items.slice(start, start + limit),
		meta: {
			limit,
			page,
			total_items: items.length,
			total_pages: Math.ceil(items.length / limit),
		},
	}
}

/** `member` → `Member`, `back-office` → `BackOffice`. */
function pascalOf(audience: string): string {
	return audience
		.split('-')
		.map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
		.join('')
}

/**
 * Applies method decorators the way TypeScript does: a route exists only
 * when its audience serves it.
 */
function decorateMethod(
	prototype: object,
	key: string,
	decorators: MethodDecorator[],
): void {
	const descriptor = Object.getOwnPropertyDescriptor(
		prototype,
		key,
	) as PropertyDescriptor
	const decorated =
		(Reflect.decorate(decorators, prototype, key, descriptor) as
			| PropertyDescriptor
			| undefined) ?? descriptor

	Object.defineProperty(prototype, key, decorated)
}

/**
 * Builds one audience's controller: `@Controller({ prefix: audience })`,
 * so the routes live at `/api/v<version>/<audience>/notifications…` and
 * the access module binds them to the audience's clients. Each route
 * checks its own permission (`AccessService.canPerformAction`)
 * and carries it as `@ACL` metadata, which the access module's audience
 * check reads; the person is always the session's.
 */
export function createNotificationAudienceController(
	plan: NotificationAudiencePlan,
): Type {
	const audience = plan.topicAudience ?? undefined
	const listRequest = createRequestSchema({
		query: (plan.routes.find(
			(route) => route.operationId === 'listNotifications',
		)?.query ?? NotificationQuerySchema) as never,
	})
	const countsRequest = createRequestSchema({
		query: (plan.routes.find(
			(route) => route.operationId === 'countNotifications',
		)?.query ?? NotificationCountsQuerySchema) as never,
	})
	// `?organization_id=` only where the organization comes from the query.
	const scopeRequest = createRequestSchema(
		plan.organization === 'query'
			? {
					query: NotificationScopeQuerySchema as never,
				}
			: {},
	)
	// Rows of a topic the document does not name are out of every read.
	const topicsScope = plan.topicCategories && {
		topics: [
			...plan.topicCategories.keys(),
		],
	}
	const responseOf = (record: NotificationInboxRecord) =>
		notificationResponseOf(record, plan.topicCategories)
	/** The person's inbox in the audience and the organization the plan names. */
	const inboxOf = (
		profile: AccessProfile,
		query?: {
			organization_id?: string | undefined
		},
	) => {
		const organizationId = notificationOrganizationOf(plan, profile, query)

		return {
			audience,
			...(organizationId !== undefined && {
				organization_id: organizationId,
			}),
			...topicsScope,
			user_id: profile.user_id,
		}
	}
	/**
	 * What the list and the counts read. With the audience's topics known, a
	 * category is the topic's of today, as the response names it: the filter
	 * narrows the scope's topics instead of reading the row's own column.
	 */
	const filteredInboxOf = (
		profile: AccessProfile,
		query: NotificationFilterQuery,
	) => ({
		...inboxOf(profile, query),
		archived_only: query.archived_only === true,
		...(plan.topicCategories
			? {
					topics: [
						...plan.topicCategories,
					]
						.filter(([, category]) => admitsCategory(query.category, category))
						.map(([topic]) => topic),
				}
			: {
					category: query.category,
				}),
		// A calendar day is the UTC one, as in every list without `tz`.
		created_at:
			query.created_at &&
			resolveDateRange(query.created_at, {
				now: new Date(),
				timeZone: 'UTC',
			}),
		search: query.search,
	})
	/** The organization of the switches and the alerts: the session's, else none. */
	const sessionOrganizationOf = (profile: AccessProfile): string | null =>
		plan.organization === 'session' ? (profile.organization_id ?? null) : null

	class NotificationAudienceController {
		constructor(
			@Inject(AccessService)
			private readonly accessService: AccessService,
			@Inject(NotificationInboxService)
			private readonly notificationInboxService: NotificationInboxService,
			@Inject(NotificationPreferenceService)
			private readonly notificationPreferenceService: NotificationPreferenceService,
			@Inject(NotificationPushDeviceService)
			private readonly notificationPushDeviceService: NotificationPushDeviceService,
			@Inject(NotificationAlertService)
			private readonly notificationAlertService: NotificationAlertService,
			@Optional()
			@Inject(ACCESS_OPTIONS)
			private readonly accessOptions?: AccessOptions,
		) {}

		async listNotifications(
			@Request(listRequest) request: RequestInput<typeof listRequest>,
			@AuthenticatedProfile() profile: AccessProfile,
		): Promise<NotificationPageResponse> {
			this.authorize(profile, 'listNotifications')

			const query = request.query as unknown as NotificationListQuery
			const { limit, page } = query.pagination
			const found = await this.notificationInboxService.list({
				...filteredInboxOf(profile, query),
				include_dismissed: query.include_dismissed === true,
				limit,
				page,
				unread_only: query.unread_only === true,
			})

			return {
				data: found.items.map(responseOf),
				meta: {
					limit,
					page,
					total_items: found.total,
					total_pages: Math.ceil(found.total / limit),
				},
			}
		}

		async countNotifications(
			@Request(countsRequest) request: RequestInput<typeof countsRequest>,
			@AuthenticatedProfile() profile: AccessProfile,
		): Promise<NotificationCountsResponse> {
			this.authorize(profile, 'countNotifications')

			return this.notificationInboxService.counts(
				filteredInboxOf(
					profile,
					request.query as unknown as NotificationFilterQuery,
				),
			)
		}

		async markNotificationRead(
			@Request(notificationRequest)
			request: RequestInput<typeof notificationRequest>,
			@AuthenticatedProfile() profile: AccessProfile,
		): Promise<NotificationResponse> {
			this.authorize(profile, 'markNotificationRead')

			return responseOf(
				await this.notificationInboxService.markRead(
					this.item(request, profile),
				),
			)
		}

		async markNotificationUnread(
			@Request(notificationRequest)
			request: RequestInput<typeof notificationRequest>,
			@AuthenticatedProfile() profile: AccessProfile,
		): Promise<NotificationResponse> {
			this.authorize(profile, 'markNotificationUnread')

			return responseOf(
				await this.notificationInboxService.markUnread(
					this.item(request, profile),
				),
			)
		}

		async dismissNotification(
			@Request(notificationRequest)
			request: RequestInput<typeof notificationRequest>,
			@AuthenticatedProfile() profile: AccessProfile,
		): Promise<NotificationResponse> {
			this.authorize(profile, 'dismissNotification')

			return responseOf(
				await this.notificationInboxService.dismiss(
					this.item(request, profile),
				),
			)
		}

		async unarchiveNotification(
			@Request(notificationRequest)
			request: RequestInput<typeof notificationRequest>,
			@AuthenticatedProfile() profile: AccessProfile,
		): Promise<NotificationResponse> {
			this.authorize(profile, 'unarchiveNotification')

			return responseOf(
				await this.notificationInboxService.unarchive(
					this.item(request, profile),
				),
			)
		}

		async markAllNotificationsRead(
			@Request(scopeRequest) request: RequestInput<typeof scopeRequest>,
			@AuthenticatedProfile() profile: AccessProfile,
		): Promise<NotificationCountsResponse> {
			this.authorize(profile, 'markAllNotificationsRead')

			return this.notificationInboxService.markAllRead(
				inboxOf(profile, request.query as NotificationScopeQuery | undefined),
			)
		}

		async listNotificationPreferences(
			@AuthenticatedProfile() profile: AccessProfile,
		): Promise<NotificationPreferencesResponse> {
			this.authorize(profile, 'listNotificationPreferences')

			const can = this.holderOf(profile)

			return {
				always: this.notificationPreferenceService.always({
					audience,
					can,
				}),
				preferences: await this.notificationPreferenceService.list({
					audience,
					can,
					organization_id: sessionOrganizationOf(profile),
					user_id: profile.user_id,
				}),
			}
		}

		async updateNotificationPreferences(
			@Body() body: NotificationPreferencesBody,
			@AuthenticatedProfile() profile: AccessProfile,
		): Promise<NotificationPreferencesResponse> {
			this.authorize(profile, 'updateNotificationPreferences')

			const can = this.holderOf(profile)

			return {
				always: this.notificationPreferenceService.always({
					audience,
					can,
				}),
				preferences: await this.notificationPreferenceService.update({
					audience,
					can,
					choices: body.preferences,
					organization_id: sessionOrganizationOf(profile),
					user_id: profile.user_id,
				}),
			}
		}

		async registerNotificationPushDevice(
			@Body() body: NotificationPushDeviceBody,
			@AuthenticatedProfile() profile: AccessProfile,
		): Promise<NotificationPushDeviceResponse> {
			this.authorize(profile, 'registerNotificationPushDevice')

			return pushDeviceResponseOf(
				await this.notificationPushDeviceService.register({
					audience: plan.audience,
					platform: body.platform,
					session_id: profile.session_id ?? null,
					token: body.token,
					user_id: profile.user_id,
				}),
			)
		}

		async revokeNotificationPushDevice(
			@Request(pushDeviceRequest)
			request: RequestInput<typeof pushDeviceRequest>,
			@AuthenticatedProfile() profile: AccessProfile,
		): Promise<NotificationPushDeviceResponse> {
			this.authorize(profile, 'revokeNotificationPushDevice')

			const { push_device_id } = request.pathParameters as {
				push_device_id: string
			}

			return pushDeviceResponseOf(
				await this.notificationPushDeviceService.revoke({
					push_device_id,
					user_id: profile.user_id,
				}),
			)
		}

		async listNotificationAlerts(
			@Request(alertsRequest) request: RequestInput<typeof alertsRequest>,
			@AuthenticatedProfile() profile: AccessProfile,
		): Promise<NotificationAlertPageResponse> {
			this.authorize(profile, 'listNotificationAlerts')

			const query = request.query as unknown as NotificationAlertListQuery
			const items = await this.notificationAlertService.list({
				audience: plan.audience,
				can: this.holderOf(profile),
				organization_id: sessionOrganizationOf(profile),
				user_id: profile.user_id,
				workspace_id: profile.workspace_id ?? null,
			})

			return pageOf(items.map(alertResponseOf), query.pagination)
		}

		/** Whether the session holds a key, from the profile it already carries. */
		private holderOf(profile: AccessProfile): (permission: string) => boolean {
			return (permission) => {
				try {
					this.accessService.canPerformAction(profile, permission)

					return true
				} catch {
					return false
				}
			}
		}

		/** The route's permission, held by the session — or 403. */
		private authorize(
			profile: AccessProfile,
			operationId: NotificationOperationId,
		): void {
			this.accessService.canPerformAction(
				profile,
				plan.permissions[operationId] as string,
			)

			// What the access module's guard does for `requireOrganization`,
			// with the same configured error: a session outside an organization
			// has none to act in.
			if (
				plan.organization === 'session' &&
				(profile.organization_id ?? null) === null
			) {
				throw (
					this.accessOptions?.organizationRequiredError?.() ??
					new AccessForbiddenException()
				)
			}
		}

		private item(
			request: {
				pathParameters: unknown
			},
			profile: AccessProfile,
		) {
			const organizationId =
				plan.organization === 'session'
					? (profile.organization_id ?? null)
					: undefined

			return {
				audience,
				...(organizationId !== undefined && {
					organization_id: organizationId,
				}),
				notification_id: (
					request.pathParameters as {
						notification_id: string
					}
				).notification_id,
				...topicsScope,
				user_id: profile.user_id,
			}
		}
	}

	Object.defineProperty(NotificationAudienceController, 'name', {
		value: `Notification${pascalOf(plan.audience)}Controller`,
	})

	for (const route of plan.routes) {
		decorateMethod(
			NotificationAudienceController.prototype,
			route.operationId as NotificationOperationId,
			[
				Route({
					description: route.description,
					method: route.method,
					parameters: {
						...(route.body !== undefined && {
							body: route.body as never,
						}),
						...(route.pathParameters !== undefined && {
							pathParameters: route.pathParameters as never,
						}),
						...(route.query !== undefined && {
							query: route.query as never,
						}),
					},
					path: controllerPathOf(route),
					responses: {
						[route.status]: route.response as never,
						exceptions: [
							...route.exceptions,
						],
					},
					summary: route.summary,
					version: plan.version,
				}),
				SetMetadata(ACL_KEY, {
					permission:
						plan.permissions[route.operationId as NotificationOperationId],
					// Read by the access module's audience check and guard; the
					// handler enforces it too (`authorize`).
					...(plan.organization === 'session' && {
						requireOrganization: true,
					}),
				}),
			],
		)
	}

	// A route the audience does not serve stays undecorated: Nest registers
	// no handler for it.
	return Reflect.decorate(
		[
			Controller({
				prefix: plan.audience,
				tag: plan.routes[0]?.tag ?? 'Notification',
			}),
			Auth(),
		],
		NotificationAudienceController,
	) as Type
}
