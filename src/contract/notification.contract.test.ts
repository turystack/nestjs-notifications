import {
	contractDocument,
	defineContract,
	verifyContract,
} from '@turystack/nestjs-server/contract'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { fixtureTopicList, stayOverdue } from '@/notifications.fixture.js'

import {
	defineNotificationAlert,
	defineNotificationAlertSource,
} from '@/alert/alert.define.js'
import { notificationRoutes } from '@/contract/notification.contract.js'
import {
	controllerPathOf,
	NOTIFICATION_ROUTES,
	notificationOrganizationOf,
	planNotificationRoutes,
} from '@/contract/notification.routes.js'
import {
	NotificationAlertQuerySchema,
	NotificationCountsQuerySchema,
	NotificationOrganizationCountsQuerySchema,
	NotificationOrganizationQuerySchema,
	NotificationPreferencesBodySchema,
	NotificationQuerySchema,
	NotificationScopeQuerySchema,
} from '@/contract/notification.schemas.js'
import { defineTopic } from '@/topic/topic.define.js'

const INBOX_PERMISSIONS = {
	countNotifications: 'management:notification.read',
	dismissNotification: 'management:notification.update',
	listNotifications: 'management:notification.read',
	markAllNotificationsRead: 'management:notification.update',
	markNotificationRead: 'management:notification.update',
	markNotificationUnread: 'management:notification.update',
	unarchiveNotification: 'management:notification.update',
} as const

const MEMBER_PERMISSIONS = {
	countNotifications: 'member:notification.read',
	dismissNotification: 'member:notification.update',
	listNotificationAlerts: 'member:alert.read',
	listNotificationPreferences: 'member:notification_preference.read',
	listNotifications: 'member:notification.read',
	markAllNotificationsRead: 'member:notification.update',
	markNotificationRead: 'member:notification.update',
	markNotificationUnread: 'member:notification.update',
	registerNotificationPushDevice: 'member:notification_push_device.register',
	revokeNotificationPushDevice: 'member:notification_push_device.revoke',
	unarchiveNotification: 'member:notification.update',
	updateNotificationPreferences: 'member:notification_preference.update',
} as const

const options = {
	audiences: {
		management: {
			permissions: INBOX_PERMISSIONS,
			topicAudience: null,
		},
		member: {
			permissions: MEMBER_PERMISSIONS,
		},
	},
}

describe('notificationRoutes', () => {
	it('declares on each audience the routes its permissions name', () => {
		const routes = notificationRoutes(options)

		expect(
			routes
				.filter((route) => route.audience === 'member')
				.map((route) => `${route.method} ${route.path}`)
				.sort(),
		).toEqual([
			'GET notification-alerts',
			'GET notification-preferences',
			'GET notifications',
			'GET notifications/counts',
			'PATCH notification-preferences',
			'POST notification-push-devices',
			'POST notification-push-devices/{push_device_id}:revoke',
			'POST notifications/{notification_id}:dismiss',
			'POST notifications/{notification_id}:mark-read',
			'POST notifications/{notification_id}:mark-unread',
			'POST notifications/{notification_id}:unarchive',
			'POST notifications:mark-all-read',
		])
		expect(
			routes
				.filter((route) => route.audience === 'management')
				.map((route) => route.operationId)
				.sort(),
		).toEqual([
			'countNotifications',
			'dismissNotification',
			'listNotifications',
			'markAllNotificationsRead',
			'markNotificationRead',
			'markNotificationUnread',
			'unarchiveNotification',
		])
	})

	it('builds an OpenAPI document per audience and mocks that verify', () => {
		const contract = defineContract({
			routes: notificationRoutes(options),
			title: 'Acme',
		})
		const document = contractDocument(contract, 'member') as {
			components: {
				schemas: Record<string, unknown>
			}
			paths: Record<string, Record<string, unknown>>
		}

		expect(verifyContract(contract)).toEqual([])
		expect(Object.keys(document.paths).sort()).toEqual([
			'/api/v1/member/notification-alerts',
			'/api/v1/member/notification-preferences',
			'/api/v1/member/notification-push-devices',
			'/api/v1/member/notification-push-devices/{push_device_id}:revoke',
			'/api/v1/member/notifications',
			'/api/v1/member/notifications/counts',
			'/api/v1/member/notifications/{notification_id}:dismiss',
			'/api/v1/member/notifications/{notification_id}:mark-read',
			'/api/v1/member/notifications/{notification_id}:mark-unread',
			'/api/v1/member/notifications/{notification_id}:unarchive',
			'/api/v1/member/notifications:mark-all-read',
		])
		expect(Object.keys(document.components.schemas)).toEqual(
			expect.arrayContaining([
				'Notification',
				'NotificationAlertPage',
				'NotificationCounts',
				'NotificationPreferences',
				'NotificationPushDevice',
			]),
		)

		const list = contract.routes.find(
			(route) =>
				route.audience === 'member' &&
				route.operationId === 'listNotifications',
		)

		expect(Object.keys(list?.mocks ?? {}).sort()).toEqual([
			'default',
			'denied',
			'empty',
		])
	})

	it('keeps the summaries and descriptions short', () => {
		for (const route of Object.values(NOTIFICATION_ROUTES)) {
			expect(route.summary.split(' ').length).toBeLessThanOrEqual(6)
			expect(route.summary).toMatch(/^([A-Z][a-z]+ ?)+$/)
			expect(route.description.length).toBeLessThanOrEqual(100)
			expect(route.description.endsWith('.')).toBe(true)
		}
	})
})

describe('planNotificationRoutes', () => {
	it('serves only the routes named, each with its own permission, and the audience as the topics’ by default', () => {
		const [plan] = planNotificationRoutes({
			audiences: {
				member: {
					permissions: {
						listNotifications: 'member:notification.read',
						registerNotificationPushDevice:
							'member:notification_push_device.register',
					},
				},
			},
		})

		expect(plan).toMatchObject({
			audience: 'member',
			permissions: {
				listNotifications: 'member:notification.read',
				registerNotificationPushDevice:
					'member:notification_push_device.register',
			},
			topicAudience: 'member',
			version: 1,
		})
		expect(plan?.routes.map((route) => route.operationId)).toEqual([
			'listNotifications',
			'registerNotificationPushDevice',
		])
	})

	it('types the keys by the project’s own union', () => {
		type ProjectKey = 'member:notification.read'

		planNotificationRoutes<ProjectKey>({
			audiences: {
				member: {
					permissions: {
						listNotifications: 'member:notification.read',
						// @ts-expect-error — no key of the project
						markNotificationRead: 'member:notification.update',
					},
				},
			},
		})
	})

	it('takes ?organization_id= on the list, the counts and mark-all-read only where the organization comes from the query', () => {
		const plans = planNotificationRoutes({
			audiences: {
				console: {
					organization: 'session',
					permissions: {
						countNotifications: 'console:notification.read',
						listNotifications: 'console:notification.read',
					},
				},
				member: {
					organization: 'query',
					permissions: MEMBER_PERMISSIONS,
				},
			},
		})
		const member = plans.find((plan) => plan.audience === 'member')
		const console = plans.find((plan) => plan.audience === 'console')
		const queryOf = (plan: typeof member, operationId: string): unknown =>
			plan?.routes.find((route) => route.operationId === operationId)?.query

		expect(member?.organization).toBe('query')
		expect(queryOf(member, 'listNotifications')).toBe(
			NotificationOrganizationQuerySchema,
		)
		expect(queryOf(member, 'countNotifications')).toBe(
			NotificationOrganizationCountsQuerySchema,
		)
		expect(queryOf(member, 'markAllNotificationsRead')).toBe(
			NotificationScopeQuerySchema,
		)
		expect(console?.organization).toBe('session')
		expect(queryOf(console, 'listNotifications')).toBe(NotificationQuerySchema)
		expect(queryOf(console, 'countNotifications')).toBe(
			NotificationCountsQuerySchema,
		)
		expect(
			planNotificationRoutes({
				audiences: {
					member: {
						permissions: {
							listNotifications: 'a:b',
						},
					},
				},
			})[0]?.organization,
		).toBeNull()
	})

	it('closes the topics, the categories and the alerts of each audience’s document to its own', () => {
		const permissions = {
			listNotificationAlerts: 'a:b',
			listNotificationPreferences: 'a:b',
			listNotifications: 'a:b',
			updateNotificationPreferences: 'a:b',
		}
		const alert = (id: string, audience: string) =>
			defineNotificationAlert({
				audience,
				category: 'billing',
				id,
				level: 'info',
				variables: z.object({}),
			})
		const documentOf = (audience: string, open = false) =>
			(
				contractDocument(
					defineContract({
						routes: notificationRoutes({
							...(!open && {
								alertSources: [
									defineNotificationAlertSource({
										alerts: [
											alert('billing.overdue', 'console'),
											alert('billing.due', 'member'),
										],
										query: () => ({
											getSQL: () => undefined,
										}),
									}),
								],
								topics: [
									...fixtureTopicList,
									stayOverdue,
									defineTopic({
										category: 'typing',
										channels: {
											realtime: true,
										},
										id: 'chat.typing',
										payload: z.object({}),
									}),
								],
							}),
							audiences: {
								console: {
									permissions,
								},
								management: {
									permissions,
									topicAudience: 'console',
								},
								member: {
									permissions,
								},
							},
						}),
						title: 'Acme',
					}),
					audience,
				) as {
					components: {
						schemas: Record<
							string,
							{
								enum?: string[]
								properties?: Record<string, unknown>
							}
						>
					}
				}
			).components.schemas
		const reference = (id: string) => ({
			$ref: `#/components/schemas/${id}`,
		})
		const member = documentOf('member')
		const consoleApp = documentOf('console')

		expect(member.NotificationTopic?.enum).toEqual([
			'chat.message_received',
			'custody.stay_received',
			'iam.code_requested',
		])
		expect(member.NotificationCategory?.enum).toEqual([
			'chat',
			'custody',
			'iam',
		])
		expect(member.NotificationAlertId?.enum).toEqual([
			'billing.due',
		])
		expect(consoleApp.NotificationTopic?.enum).toEqual([
			'billing.invoice_overdue',
			'chat.message_received',
			'custody.stay_overdue',
			'iam.code_requested',
		])
		expect(consoleApp.NotificationAlertId?.enum).toEqual([
			'billing.overdue',
		])
		expect(documentOf('management').NotificationTopic).toEqual(
			consoleApp.NotificationTopic,
		)
		// An app without alerts keeps the open string: no value would fit.
		expect(documentOf('management').NotificationAlertId).toBeUndefined()

		for (const model of [
			'Notification',
			'NotificationPreferenceAlways',
		]) {
			expect(member[model]?.properties).toMatchObject({
				category: reference('NotificationCategory'),
				topic: reference('NotificationTopic'),
			})
		}

		expect(member.NotificationPreference?.properties?.category).toEqual(
			reference('NotificationCategory'),
		)
		expect(member.NotificationAlert?.properties?.id).toEqual(
			reference('NotificationAlertId'),
		)

		const open = documentOf('member', true)

		expect(open.NotificationTopic).toBeUndefined()
		expect(open.Notification?.properties?.topic).toMatchObject({
			type: 'string',
		})
	})

	it('takes only the audience’s categories in the change of the switches', () => {
		const [plan] = planNotificationRoutes({
			audiences: {
				member: {
					permissions: {
						updateNotificationPreferences: 'a:b',
					},
				},
			},
			topics: [
				...fixtureTopicList,
				stayOverdue,
			],
		})
		const body = plan?.routes[0]?.body as z.ZodType
		const accepts = (category: string) =>
			body.safeParse({
				preferences: [
					{
						category,
						channel: 'push',
						enabled: false,
					},
				],
			}).success

		expect(accepts('custody')).toBe(true)
		expect(accepts('billing')).toBe(false)
	})

	it('reads the organization from the session, from the query, or none', () => {
		const profile = {
			organization_id: 'org_1',
		}

		expect(
			notificationOrganizationOf(
				{
					organization: 'session',
				},
				profile,
				{
					organization_id: 'org_9',
				},
			),
		).toBe('org_1')
		expect(
			notificationOrganizationOf(
				{
					organization: 'session',
				},
				{
					organization_id: null,
				},
			),
		).toBeNull()
		expect(
			notificationOrganizationOf(
				{
					organization: 'query',
				},
				profile,
				{
					organization_id: 'org_9',
				},
			),
		).toBe('org_9')
		expect(
			notificationOrganizationOf(
				{
					organization: 'query',
				},
				profile,
				{},
			),
		).toBeUndefined()
		expect(
			notificationOrganizationOf(
				{
					organization: null,
				},
				profile,
			),
		).toBeUndefined()
	})

	it('refuses what no route can serve', () => {
		const refusals: [
			unknown,
			RegExp,
		][] = [
			[
				{
					audiences: {},
				},
				/name no audience/,
			],
			[
				{
					audiences: {
						Member: {
							permissions: {
								listNotifications: 'a:b',
							},
						},
					},
				},
				/no path segment/,
			],
			[
				{
					audiences: {
						member: {},
					},
				},
				/names no route/,
			],
			[
				{
					audiences: {
						member: {
							permissions: {},
						},
					},
				},
				/names no route/,
			],
			[
				{
					audiences: {
						member: {
							permissions: {
								listNotifications: 'nope',
							},
						},
					},
				},
				/permissions\.listNotifications is "nope", which is no `subject:action` key/,
			],
			[
				{
					audiences: {
						member: {
							permissions: {
								listInvoices: 'a:b',
							},
						},
					},
				},
				/names "listInvoices", which is no notification route/,
			],
			[
				{
					audiences: {
						member: {
							permissions: {
								listNotifications: 'a:b',
							},
							version: 0,
						},
					},
				},
				/no positive integer/,
			],
			[
				{
					audiences: {
						member: {
							organization: 'header',
							permissions: {
								listNotifications: 'a:b',
							},
						},
					},
				},
				/'session' or 'query'/,
			],
		]

		for (const [input, message] of refusals) {
			expect(() => planNotificationRoutes(input as never)).toThrow(message)
		}

		expect(() => planNotificationRoutes(undefined as never)).toThrow(
			/name no audience/,
		)
	})
})

describe('the route schemas', () => {
	it('reads the list query as query-dsl does: page pagination, the switches and the filters', () => {
		expect(
			NotificationQuerySchema.parse({
				limit: '20',
				page: '2',
				unread_only: 'true',
			}),
		).toEqual({
			archived_only: undefined,
			category: undefined,
			created_at: undefined,
			include_dismissed: undefined,
			pagination: {
				limit: 20,
				mode: 'page',
				page: 2,
			},
			search: undefined,
			unread_only: true,
		})
		expect(
			NotificationQuerySchema.safeParse({
				limit: '51',
			}).success,
		).toBe(false)
	})

	it('reads the filters alike on the list and the counts, any category where the app names none', () => {
		const query = {
			archived_only: 'true',
			category: '!custody,chat',
			created_at: '>=2026-01-01',
			search: 'ana*',
		}
		const filters = {
			archived_only: true,
			category: {
				operator: 'not_in',
				values: [
					'custody',
					'chat',
				],
			},
			created_at: {
				greaterThanOrEqual: {
					date: '2026-01-01',
					kind: 'date',
				},
				operator: 'range',
			},
			search: {
				fields: [
					'text',
				],
				mode: 'starts_with',
				term: 'ana',
			},
		}

		expect(NotificationCountsQuerySchema.parse(query)).toEqual(filters)
		expect(NotificationQuerySchema.parse(query)).toMatchObject(filters)
		expect(
			NotificationCountsQuerySchema.safeParse({
				category: 'custody,!chat',
			}).success,
		).toBe(false)
		expect(
			NotificationCountsQuerySchema.parse({
				category: ' ',
			}),
		).toMatchObject({
			category: undefined,
		})
	})

	it('closes the category filter to the audience’s own', () => {
		for (const organization of [
			undefined,
			'query',
		] as const) {
			const [plan] = planNotificationRoutes({
				audiences: {
					member: {
						organization,
						permissions: {
							countNotifications: 'a:b',
							listNotifications: 'a:b',
						},
					},
				},
				topics: fixtureTopicList,
			})

			expect(plan?.routes).toHaveLength(2)

			for (const route of plan?.routes ?? []) {
				const query = route.query as z.ZodType

				expect(
					query.safeParse({
						category: 'custody',
					}).success,
				).toBe(true)
				// The console's own, and no one's.
				expect(
					query.safeParse({
						category: 'billing',
					}).success,
				).toBe(false)
			}
		}
	})

	it('reads ?organization_id= and the alerts’ page as query-dsl does', () => {
		expect(
			NotificationOrganizationQuerySchema.parse({
				organization_id: 'org_1',
			}),
		).toMatchObject({
			organization_id: 'org_1',
		})
		expect(NotificationScopeQuerySchema.parse({})).toEqual({
			organization_id: undefined,
		})
		expect(
			NotificationScopeQuerySchema.safeParse({
				organization_id: '',
			}).success,
		).toBe(false)
		expect(
			NotificationAlertQuerySchema.parse({
				limit: '5',
			}).pagination,
		).toMatchObject({
			limit: 5,
			page: 1,
		})
	})

	it('needs at least one switch to change', () => {
		expect(
			NotificationPreferencesBodySchema.safeParse({
				preferences: [],
			}).success,
		).toBe(false)
	})

	it('turns a path into the controller’s form', () => {
		expect(controllerPathOf(NOTIFICATION_ROUTES.markNotificationRead)).toBe(
			'notifications/:notification_id::mark-read',
		)
		expect(controllerPathOf(NOTIFICATION_ROUTES.markAllNotificationsRead)).toBe(
			'notifications::mark-all-read',
		)
		expect(controllerPathOf(NOTIFICATION_ROUTES.listNotifications)).toBe(
			'notifications',
		)
	})
})
