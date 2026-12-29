import {
	contractDocument,
	defineContract,
	type MockContext,
	verifyContract,
} from '@turystack/nestjs-server/contract'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
	fixtureTopicList,
	stayOverdue,
	stayReceived,
} from '@/notifications.fixture.js'

import {
	defineNotificationAlert,
	defineNotificationAlertSource,
} from '@/alert/alert.define.js'
import { notificationRoutes } from '@/contract/notification.contract.js'
import {
	defineNotifications,
	notificationInboxOf,
} from '@/contract/notification.define.js'
import { notificationDocument } from '@/contract/notification.document.js'
import { defineTopic } from '@/topic/topic.define.js'

const PERMISSIONS = [
	'backoffice:notification.read',
	'backoffice:notification.update',
	'console:notification.read',
	'console:notification.update',
	'console:notification_alert.read',
	'console:notification_preference.read',
	'console:notification_preference.update',
	'console:notification_push_device.register',
	'console:notification_push_device.revoke',
	'customer:notification.read',
	'customer:notification.update',
	'customer:notification_push_device.register',
	'customer:notification_push_device.revoke',
] as const

const invoiceOverdue = defineNotificationAlert({
	audiences: [
		'management',
		'console',
	],
	category: 'billing',
	id: 'billing.invoice_overdue',
	level: 'critical',
	variables: z.object({
		invoice_id: z.string(),
		note: z.string().optional(),
	}),
})

const billing = {
	alertSources: [
		defineNotificationAlertSource({
			alerts: [
				invoiceOverdue,
			],
			query: () => ({
				getSQL: () => undefined,
			}),
		}),
	],
}

const example = {
	alert: {
		category: 'billing',
		id: 'billing.invoice_overdue',
		variables: {
			invoice_id: 'inv_1',
		},
	},
	notification: {
		category: 'custody',
		payload: {
			custody_stay_id: 'stay_1',
			gear_name: 'Kite 9 m',
		},
		topic: 'custody.stay_overdue',
	},
}

const TOPICS = [
	...fixtureTopicList,
	stayOverdue,
]

const notifications = defineNotifications({
	audiences: {
		backoffice: [
			'inbox',
		],
		console: {
			organization: 'session',
			serves: [
				'inbox',
				'preferences',
				'alerts',
			],
		},
		management: {
			example,
			like: 'console',
			push: true,
		},
		member: {
			namespace: 'customer',
			organization: 'query',
			serves: [
				'inbox',
				'push',
			],
		},
	},
	domains: [
		{
			topics: TOPICS,
		},
		billing,
	],
	permissions: PERMISSIONS,
})

const routeOf = (audience: string, operationId: string) =>
	notificationRoutes(notifications).find(
		(route) => route.audience === audience && route.operationId === operationId,
	)

describe('defineNotifications', () => {
	it('deduces the key of each route from the namespace of the app', () => {
		expect(notifications.audiences.backoffice.permissions).toEqual({
			countNotifications: 'backoffice:notification.read',
			dismissNotification: 'backoffice:notification.update',
			listNotifications: 'backoffice:notification.read',
			markAllNotificationsRead: 'backoffice:notification.update',
			markNotificationRead: 'backoffice:notification.update',
			markNotificationUnread: 'backoffice:notification.update',
			unarchiveNotification: 'backoffice:notification.update',
		})
		expect(notifications.audiences.member).toMatchObject({
			organization: 'query',
			permissions: {
				listNotifications: 'customer:notification.read',
				registerNotificationPushDevice:
					'customer:notification_push_device.register',
				revokeNotificationPushDevice:
					'customer:notification_push_device.revoke',
			},
			topicAudience: 'member',
		})
		expect(notifications.audiences.member.permissions).not.toHaveProperty(
			'listNotificationAlerts',
		)
	})

	it('gives another app of an audience its keys, topics and organization, and push of its own', () => {
		const { console, management } = notifications.audiences

		expect(management).toEqual({
			...console,
			example,
			permissions: {
				...console.permissions,
				registerNotificationPushDevice:
					'console:notification_push_device.register',
				revokeNotificationPushDevice: 'console:notification_push_device.revoke',
			},
		})
	})

	it('joins the domains listed, and refuses a topic declared twice', () => {
		expect(notifications.topics).toEqual(TOPICS)
		expect(notifications.alertSources).toEqual(billing.alertSources)
		expect(() =>
			defineNotifications({
				audiences: {
					backoffice: [
						'inbox',
					],
				},
				domains: [
					{
						topics: [
							stayOverdue,
						],
					},
					{
						topics: [
							stayOverdue,
						],
					},
				],
				permissions: PERMISSIONS,
			}),
		).toThrow('"custody.stay_overdue" is declared twice')
	})

	it('refuses, as it compiles and as it runs, a namespace without the keys', () => {
		expect(() =>
			defineNotifications({
				audiences: {
					// @ts-expect-error no `partner:notification.read` in the catalogue
					partner: [
						'inbox',
					],
				},
				domains: [],
				permissions: PERMISSIONS,
			}),
		).toThrow(
			'"partner" needs partner:notification.read, partner:notification.update',
		)
		expect(() =>
			defineNotifications({
				audiences: {
					// @ts-expect-error `customer` holds no alert key
					member: {
						namespace: 'customer',
						serves: [
							'inbox',
							'alerts',
						],
					},
				},
				domains: [],
				permissions: PERMISSIONS,
			}),
		).toThrow('customer:notification_alert.read')
		expect(() =>
			defineNotifications({
				audiences: {
					backoffice: [
						'inbox',
					],
					// @ts-expect-error `backoffice` holds no push key
					support: {
						like: 'backoffice',
						push: true,
					},
				},
				domains: [],
				permissions: PERMISSIONS,
			}),
		).toThrow('backoffice:notification_push_device.register')
	})

	it('refuses an app like one that declares nothing of its own', () => {
		for (const like of [
			'nobody',
			'second',
		]) {
			expect(() =>
				defineNotifications({
					audiences: {
						console: [
							'inbox',
						],
						first: {
							like,
						} as never,
						second: {
							like: 'console',
						},
					},
					domains: [],
					permissions: PERMISSIONS,
				}),
			).toThrow(`"first" is like "${like}"`)
		}
	})

	it('says which part of the inbox an app shows', () => {
		expect(notifications.inboxOf('management')).toEqual({
			audience: 'console',
			topics: expect.arrayContaining([
				'custody.stay_overdue',
				'chat.message_received',
			]),
		})
		expect(notifications.inboxOf('management').topics).not.toContain(
			'custody.stay_received',
		)
		expect(() => notificationInboxOf(notifications, 'nobody')).toThrow(
			'no routes are declared for the audience "nobody"',
		)
	})
})

describe('the examples of the routes', () => {
	const contextOf = (body: unknown) =>
		({
			body,
		}) as unknown as MockContext<never>

	it('shows every category in the preferences, and adds up the changes', () => {
		const read = routeOf('console', 'listNotificationPreferences')?.mocks
			.default as unknown as {
			always: unknown[]
			preferences: {
				category: string
				channel: string
				enabled: boolean
			}[]
		}
		const change = routeOf('console', 'updateNotificationPreferences')?.mocks
			.default as unknown as (context: MockContext<never>) => typeof read
		const [first, second] = read.preferences

		expect(
			new Set(read.preferences.map(({ category }) => category)).size,
		).toBeGreaterThan(1)

		change(
			contextOf({
				preferences: [
					{
						...first,
						enabled: false,
					},
				],
			}),
		)

		const body = {
			preferences: [
				{
					...second,
					enabled: false,
				},
			],
		}
		const answer = change(contextOf(body))

		expect(answer.preferences.map(({ enabled }) => enabled)).toEqual(
			read.preferences.map((_, index) => index > 1),
		)
		// What the Design keeps for the next read is the whole list.
		expect(body.preferences).toEqual(answer.preferences)
	})

	it("shows the audience's own notification and alert, and only there", () => {
		expect(
			routeOf('management', 'listNotifications')?.mocks.default,
		).toMatchObject({
			data: [
				example.notification,
			],
		})
		expect(
			routeOf('management', 'markNotificationRead')?.mocks.default,
		).toMatchObject(example.notification)
		expect(
			routeOf('management', 'listNotificationAlerts')?.mocks.default,
		).toMatchObject({
			data: [
				example.alert,
			],
		})
		expect(
			routeOf('console', 'markNotificationRead')?.mocks.default,
		).not.toMatchObject(example.notification)
		expect(
			verifyContract(
				defineContract({
					routes: notificationRoutes(notifications),
					title: 'Acme',
				}),
			),
		).toEqual([])
	})

	it.each([
		[
			'a payload the topic refuses',
			{
				notification: {
					...example.notification,
					payload: {},
				},
			},
			'topic "custody.stay_overdue"',
		],
		[
			'a topic nobody declared',
			{
				notification: {
					payload: {},
					topic: 'custody.unknown',
				},
			},
			'topic "custody.unknown"',
		],
		[
			'variables the alert refuses',
			{
				alert: {
					...example.alert,
					variables: {},
				},
			},
			'alert "billing.invoice_overdue"',
		],
	])('refuses %s', (_, wrong, named) => {
		expect(() =>
			notificationRoutes({
				...notifications,
				audiences: {
					management: {
						...notifications.audiences.management,
						example: wrong,
					},
				},
			}),
		).toThrow(`the example of "management" is no answer of the ${named}`)
	})
})

describe('notificationDocument', () => {
	const ROOM = '/chat/conversation/{conversation_id}'
	const conversationId = z.string().meta({
		description: 'Conversation it is about',
		example: 'cnv_1',
	})
	const document = notificationDocument(notifications, {
		audiences: [
			'management',
		],
		realtime: {
			channels: {
				conversation: ROOM,
			},
			descriptions: {
				workspace_id: 'Workspace id',
			},
			events: [
				{
					channel: ROOM,
					schema: z.object({
						conversation_id: conversationId,
						topic: z.enum([
							'a',
							'b',
						]),
						type: z.literal('message.created'),
						workspace_id: z.null(),
					}),
				},
				{
					channel: ROOM,
					schema: z.object({
						audience: z.number(),
						conversation_id: conversationId.optional(),
						type: z.literal('conversation.closed'),
					}),
				},
			],
		},
	})
	type Said = {
		components: {
			schemas: Record<
				string,
				{
					properties: Record<string, Record<string, unknown>>
					required: string[]
				}
			>
		}
		'x-notices': {
			alerts: Record<string, unknown>
			topics: Record<string, unknown>
		}
		'x-realtime': {
			channels: unknown
			types: Record<string, unknown>
		}
	}

	it('says the keys of each topic and alert the app shows, and the payload stays open', () => {
		const { components, 'x-notices': notices } = document(
			contractDocument(
				defineContract({
					routes: notificationRoutes(notifications),
					title: 'Acme',
				}),
				'management',
			),
			'management',
		) as unknown as Said

		expect(notices.alerts).toEqual({
			'billing.invoice_overdue': {
				keys: [
					'invoice_id',
					'note',
				],
				required: [
					'invoice_id',
				],
			},
		})
		expect(notices.topics).toHaveProperty([
			stayOverdue.id,
		])
		expect(notices.topics).not.toHaveProperty([
			stayReceived.id,
		])
		expect(
			components.schemas.Notification?.properties.payload,
		).not.toHaveProperty('properties')
	})

	it('says what the app hears, in one model', () => {
		const said = document(
			{
				components: {
					schemas: {
						Kept: {},
					},
				},
			},
			'management',
		) as unknown as Said
		const event = said.components.schemas.RealtimeEvent

		expect(Object.keys(said.components.schemas)).toEqual([
			'Kept',
			'RealtimeEvent',
		])
		expect(said['x-realtime'].channels).toEqual({
			conversation: ROOM,
			user: '/user/{user_id}',
		})
		expect(Object.keys(said['x-realtime'].types)).toEqual([
			'notification.created',
			'message.created',
			'conversation.closed',
		])
		expect(said['x-realtime'].types['conversation.closed']).toEqual({
			channel: ROOM,
			keys: [
				'audience',
				'conversation_id',
				'type',
			],
			required: [
				'audience',
				'type',
			],
		})
		// Only the type is always there; a key of several events takes them all.
		expect(event?.required).toEqual([
			'type',
		])
		expect(event?.properties.workspace_id).toMatchObject({
			description: 'Workspace id',
		})
		expect(event?.properties.audience).not.toHaveProperty('type')
		expect(event?.properties.topic).toMatchObject({
			type: 'string',
		})
	})

	it('leaves every other document as it is', () => {
		const other = {
			components: {
				schemas: {},
			},
		}

		expect(document(other, 'console')).toBe(other)
		expect(document(other, 'auth')).toBe(other)
	})

	it('says it on every audience, without the realtime, when neither is given', () => {
		const said = notificationDocument(notifications)(
			{
				components: {
					schemas: {},
				},
			},
			'console',
		)

		expect(said).toHaveProperty('x-notices')
		expect(said).not.toHaveProperty('x-realtime')
	})

	it('refuses an unknown audience and an event declared twice', () => {
		expect(() =>
			notificationDocument(notifications, {
				audiences: [
					'nobody',
				],
			}),
		).toThrow('"nobody"')
		expect(() =>
			notificationDocument(notifications, {
				realtime: {
					events: [
						{
							channel: ROOM,
							schema: z.object({
								type: z.literal('notification.created'),
							}),
						},
					],
				},
			}),
		).toThrow('"notification.created" is declared twice')
	})
})
