import {
	type INestApplication,
	Injectable,
	Module,
	VersioningType,
} from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
	type AccessAudiences,
	AccessModule,
	type AccessProfile,
	type AccessProfileResolver,
	AccessTokenService,
} from '@turystack/nestjs-access'
import { AppErrorTransform, Server } from '@turystack/nestjs-server'
import { defineContract, diffContract } from '@turystack/nestjs-server/contract'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { fixtureDirectory, fixtureTopicList } from '@/notifications.fixture.js'
import { createNotificationsTestingModule } from '@/testing.js'

import {
	defineNotificationAlert,
	defineNotificationAlertSource,
	type NotificationAlertQuery,
	type NotificationAlertScope,
} from '@/alert/alert.define.js'
import type { NotificationAlertQueryRunner } from '@/alert/alert.query-runner.js'
import { notificationRoutes } from '@/contract/notification.contract.js'
import type {
	NotificationRoutePermissions,
	NotificationRoutesOptions,
} from '@/contract/notification.routes.js'
import { NotificationRoutesModule } from '@/routes/notification-routes.module.js'
import { type AnyTopic, defineTopic } from '@/topic/topic.define.js'

/** The keys a full notification user holds in a namespace. */
const NOTIFICATION_KEYS = [
	'notification.read',
	'notification.update',
	'notification_preference.read',
	'notification_preference.update',
	'notification_push_device.register',
	'notification_push_device.revoke',
	'alert.read',
] as const

/** Every route of an audience, each with its own key of the namespace. */
function routePermissionsOf(namespace: string): NotificationRoutePermissions {
	return {
		countNotifications: `${namespace}:notification.read`,
		dismissNotification: `${namespace}:notification.update`,
		listNotificationAlerts: `${namespace}:alert.read`,
		listNotificationPreferences: `${namespace}:notification_preference.read`,
		listNotifications: `${namespace}:notification.read`,
		markAllNotificationsRead: `${namespace}:notification.update`,
		markNotificationRead: `${namespace}:notification.update`,
		markNotificationUnread: `${namespace}:notification.update`,
		registerNotificationPushDevice: `${namespace}:notification_push_device.register`,
		revokeNotificationPushDevice: `${namespace}:notification_push_device.revoke`,
		unarchiveNotification: `${namespace}:notification.update`,
		updateNotificationPreferences: `${namespace}:notification_preference.update`,
	}
}

/** Each person signs in through one client: the audience binds it. */
const PROFILES: Record<string, AccessProfile> = {
	ana: {
		client: 'member-app',
		organization_id: 'org-1',
		organization_role: {
			name: 'Member',
			permission_ids: NOTIFICATION_KEYS.map((key) => `customer:${key}`),
			role_id: 'role-member',
		},
		session_id: 'ses_ana',
		user_id: 'usr_ana',
	},
	carol: {
		client: 'console-app',
		organization_id: 'org-1',
		organization_role: {
			name: 'Owner',
			permission_ids: [
				...NOTIFICATION_KEYS.map((key) => `console:${key}`),
				'console:invoice.read',
			],
			role_id: 'role-owner',
		},
		user_id: 'usr_carol',
	},
	dan: {
		client: 'console-app',
		organization_id: null,
		organization_role: {
			name: 'Owner',
			permission_ids: NOTIFICATION_KEYS.map((key) => `console:${key}`),
			role_id: 'role-owner',
		},
		user_id: 'usr_dan',
	},
	eve: {
		client: 'member-app',
		organization_id: 'org-1',
		organization_role: {
			name: 'Reader',
			permission_ids: [
				'customer:notification.read',
			],
			role_id: 'role-reader',
		},
		user_id: 'usr_eve',
	},
	nil: {
		client: 'member-app',
		organization_id: 'org-1',
		user_id: 'usr_nil',
	},
}

@Injectable()
class ProfileResolverService implements AccessProfileResolver {
	async resolveProfile(userId: string): Promise<AccessProfile | null> {
		return (
			Object.values(PROFILES).find((profile) => profile.user_id === userId) ??
			null
		)
	}
}

/**
 * The billing domain's one statement, as a fake runner answers it: the
 * rows of every billing alert, for the scope it was built from.
 */
class BillingAlertRunner implements NotificationAlertQueryRunner {
	readonly scopes: NotificationAlertScope[] = []

	async execute(query: NotificationAlertQuery) {
		const { scope } = query as unknown as {
			scope: NotificationAlertScope
		}

		this.scopes.push(scope)

		return [
			{
				alert_id: 'billing.invoice_past_due',
				since: new Date('2026-01-05T00:00:00.000Z'),
				subject_id: 'inv_1',
				variables: {
					invoice_number: 'A-1',
				},
			},
			{
				alert_id: 'billing.invoice_past_due',
				// The driver may hand an instant back as text.
				since: '2026-01-02T00:00:00.000Z',
				subject_id: 'inv_2',
				variables: '{"invoice_number":"A-2"}',
			},
			{
				alert_id: 'billing.payment_method_expiring',
				since: null,
				subject_id: 'pm_1',
				variables: {
					last4: '4242',
				},
			},
			{
				alert_id: 'billing.trial_ending',
				since: null,
				subject_id: String(scope.organization_id),
				variables: {},
			},
		]
	}
}

const invoicePastDue = defineNotificationAlert({
	action: {
		kind: 'open',
		to: (alert) => `/billing/invoices/${alert.subject_id}`,
	},
	audience: 'console',
	category: 'billing',
	id: 'billing.invoice_past_due',
	level: 'critical',
	permission: 'console:invoice.read',
	variables: z.object({
		invoice_number: z.string(),
	}),
})

const paymentMethodExpiring = defineNotificationAlert({
	audience: 'console',
	category: 'billing',
	id: 'billing.payment_method_expiring',
	level: 'warning',
	permission: 'console:payment.read',
	variables: z.object({
		last4: z.string(),
	}),
})

const trialEnding = defineNotificationAlert({
	audience: 'console',
	category: 'billing',
	id: 'billing.trial_ending',
	level: 'info',
	variables: z.object({}),
})

const billingAlertSource = defineNotificationAlertSource({
	alerts: [
		invoicePastDue,
		paymentMethodExpiring,
		trialEnding,
	],
	// The fake runner reads the scope back; a real source is sql`…`.
	query: (scope) =>
		({
			getSQL: () => undefined,
			scope,
		}) as NotificationAlertQuery,
})

const ACCESS_AUDIENCES: AccessAudiences = {
	console: {
		clients: [
			'console-app',
		],
		permissions: 'console',
	},
	member: {
		clients: [
			'member-app',
		],
		permissions: 'customer',
	},
}

const ACCESS = {
	audiences: ACCESS_AUDIENCES,
	permissions: {
		console: [
			...NOTIFICATION_KEYS,
			'invoice.read',
			'payment.read',
		],
		customer: [
			...NOTIFICATION_KEYS,
		],
	},
	profileResolver: ProfileResolverService,
	secret: 'test-secret-test-secret-test-secret',
}

const ROUTES: NotificationRoutesOptions = {
	audiences: {
		console: {
			organization: 'session',
			permissions: routePermissionsOf('console'),
		},
		member: {
			organization: 'query',
			permissions: routePermissionsOf('customer'),
		},
	},
}

/** The same routes, their documents closed to the topics and alerts registered. */
const CLOSED_ROUTES: NotificationRoutesOptions = {
	...ROUTES,
	alertSources: [
		billingAlertSource,
	],
	topics: fixtureTopicList,
}

let app: INestApplication | undefined

afterEach(async () => {
	await app?.close()
	app = undefined
})

async function boot(
	routes: NotificationRoutesOptions = ROUTES,
	topics: readonly AnyTopic[] = fixtureTopicList,
) {
	const runner = new BillingAlertRunner()
	const notifications = createNotificationsTestingModule({
		alertQueryRunner: runner,
		alertSources: [
			billingAlertSource,
		],
		recipients: fixtureDirectory,
		topics,
	})
	const moduleRef = await Test.createTestingModule({
		imports: [
			AccessModule.register(ACCESS),
			notifications.module,
			NotificationRoutesModule.register(routes),
		],
	}).compile()

	app = moduleRef.createNestApplication({
		logger: false,
	})
	// What Server.create installs: /api, URI versions, the error body.
	app.setGlobalPrefix('api')
	app.enableVersioning({
		type: VersioningType.URI,
	})
	// biome-ignore lint/correctness/useHookAtTopLevel: Nest's method, not a React hook
	app.useGlobalFilters(new AppErrorTransform())
	await app.listen(0)

	const base = `${await app.getUrl()}/api/v1`
	const tokens = moduleRef.get(AccessTokenService)
	const tokenOf = async (userId: string) =>
		(await tokens.issueTokens(userId)).access_token
	const call = async (
		method: string,
		path: string,
		userId = 'usr_ana',
		body?: unknown,
		audience = 'member',
	) => {
		const response = await fetch(`${base}/${audience}/${path}`, {
			...(body !== undefined && {
				body: JSON.stringify(body),
			}),
			headers: {
				authorization: `Bearer ${await tokenOf(userId)}`,
				'content-type': 'application/json',
			},
			method,
		})

		return {
			body: (await response.json().catch(() => null)) as Record<
				string,
				unknown
			> | null,
			status: response.status,
		}
	}

	return {
		call,
		notifications,
		runner,
	}
}

async function recordFor(
	notifications: ReturnType<typeof createNotificationsTestingModule>,
	key: string,
	audience: string | null,
	overrides: {
		organization_id?: string | null
		user_id?: string
	} = {},
) {
	return (
		await notifications.stores.inbox.record({
			actor_user_id: null,
			audience,
			category: 'custody',
			key,
			organization_id: null,
			payload: {
				gear_name: 'Bike 12m',
			},
			recorded_at: new Date('2026-01-01T00:00:00.000Z'),
			topic: 'custody.stay_received',
			user_id: 'usr_ana',
			workspace_id: null,
			...overrides,
		})
	).notification
}

describe('NotificationRoutesModule — the inbox', () => {
	it('lists the person’s notifications of the audience, paged, without the key', async () => {
		const { call, notifications } = await boot()

		await recordFor(notifications, 'k1', null)
		await recordFor(notifications, 'k2', 'member')
		await recordFor(notifications, 'k3', 'console')

		const page = await call('GET', 'notifications?limit=1&page=2')

		expect(page.status).toBe(200)
		expect(page.body?.meta).toEqual({
			limit: 1,
			page: 2,
			total_items: 2,
			total_pages: 2,
		})
		expect(
			(page.body?.data as Record<string, unknown>[] | undefined)?.[0],
		).toEqual({
			actor_user_id: null,
			audience: null,
			category: 'custody',
			created_at: '2026-01-01T00:00:00.000Z',
			dismissed_at: null,
			notification_id: 'notification-1',
			organization_id: null,
			payload: {
				gear_name: 'Bike 12m',
			},
			read_at: null,
			topic: 'custody.stay_received',
			workspace_id: null,
		})
		expect((await call('GET', 'notifications/counts')).body).toEqual({
			total: 2,
			unread: 2,
		})
	})

	it('reads, unreads and dismisses one, answering it, and reads all answering the counts', async () => {
		const { call, notifications } = await boot()
		const row = await recordFor(notifications, 'k1', 'member')

		await recordFor(notifications, 'k2', 'member')

		const read = await call(
			'POST',
			`notifications/${row.notification_id}:mark-read`,
		)

		expect(read.status).toBe(200)
		expect(read.body?.read_at).toBe('2026-01-01T00:00:00.000Z')
		expect(
			(await call('POST', `notifications/${row.notification_id}:mark-unread`))
				.body?.read_at,
		).toBeNull()
		expect(
			(await call('POST', `notifications/${row.notification_id}:dismiss`)).body
				?.dismissed_at,
		).toBe('2026-01-01T00:00:00.000Z')
		expect(await call('POST', 'notifications:mark-all-read')).toEqual({
			body: {
				total: 1,
				unread: 0,
			},
			status: 200,
		})
	})

	it('lists and counts the archived ones, brings one back, and refuses another app’s and a reader', async () => {
		const { call, notifications } = await boot()
		const row = await recordFor(notifications, 'k1', 'member')
		const consoleRow = await recordFor(notifications, 'k2', 'console')
		const archived = async () => [
			(await call('GET', 'notifications?archived_only=true')).body?.meta,
			(await call('GET', 'notifications/counts?archived_only=true')).body,
		]
		const unarchive = (id: string, userId?: string) =>
			call('POST', `notifications/${id}:unarchive`, userId)

		await call('POST', `notifications/${row.notification_id}:dismiss`)

		expect(await archived()).toMatchObject([
			{
				total_items: 1,
			},
			{
				total: 1,
				unread: 1,
			},
		])

		const back = await unarchive(row.notification_id)

		expect(back.status).toBe(200)
		expect(back.body?.dismissed_at).toBeNull()
		expect((await unarchive(row.notification_id)).status).toBe(200)
		expect(await archived()).toMatchObject([
			{
				total_items: 0,
			},
			{
				total: 0,
			},
		])
		expect(await unarchive(consoleRow.notification_id)).toMatchObject({
			body: {
				code: 'notifications.notification_not_found',
			},
			status: 404,
		})
		expect((await unarchive(row.notification_id, 'usr_eve')).status).toBe(403)
	})

	it('filters the list and the counts by category, date and text', async () => {
		const { call, notifications } = await boot()

		await recordFor(notifications, 'k1', 'member')

		for (const [query, total] of [
			[
				'category=custody',
				1,
			],
			[
				'category=!custody',
				0,
			],
			[
				'created_at==2026-01-01',
				1,
			],
			[
				'created_at=>2026-01-01',
				0,
			],
			[
				'search=bike',
				1,
			],
			[
				'search=gear_name',
				0,
			],
		] as const) {
			expect(
				(await call('GET', `notifications?${query}`)).body?.meta,
				query,
			).toMatchObject({
				total_items: total,
			})
			expect(
				(await call('GET', `notifications/counts?${query}`)).body?.total,
				query,
			).toBe(total)
		}

		expect((await call('GET', 'notifications?created_at=x')).status).toBe(400)
	})

	it('answers 404 for a notification of another app, and 403 without the permission', async () => {
		const { call, notifications } = await boot()
		const consoleRow = await recordFor(notifications, 'k1', 'console')

		const missing = await call(
			'POST',
			`notifications/${consoleRow.notification_id}:mark-read`,
		)

		expect(missing.status).toBe(404)
		expect(missing.body?.code).toBe('notifications.notification_not_found')
		expect((await call('GET', 'notifications', 'usr_nil')).status).toBe(403)
	})

	it('checks each route’s own permission: reading is not marking', async () => {
		const { call, notifications } = await boot()
		const row = await recordFor(notifications, 'k1', 'member', {
			user_id: 'usr_eve',
		})

		expect((await call('GET', 'notifications', 'usr_eve')).status).toBe(200)
		expect((await call('GET', 'notifications/counts', 'usr_eve')).status).toBe(
			200,
		)
		expect(
			(
				await call(
					'POST',
					`notifications/${row.notification_id}:mark-read`,
					'usr_eve',
				)
			).status,
		).toBe(403)
		expect(
			(await call('POST', 'notifications:mark-all-read', 'usr_eve')).status,
		).toBe(403)
		expect(
			(await call('GET', 'notification-preferences', 'usr_eve')).status,
		).toBe(403)
	})
})

describe('NotificationRoutesModule — a closed list of topics', () => {
	it('answers the inbox without the rows of a topic that left the list, and the others under their category of today', async () => {
		const { call, notifications } = await boot({
			...ROUTES,
			topics: fixtureTopicList,
		})
		const record = async (topic: string, category: string) =>
			(
				await notifications.stores.inbox.record({
					actor_user_id: null,
					audience: 'member',
					category,
					key: `${topic}:usr_ana:1`,
					organization_id: null,
					payload: {},
					recorded_at: new Date('2026-01-01T00:00:00.000Z'),
					topic,
					user_id: 'usr_ana',
					workspace_id: null,
				})
			).notification

		await record('custody.stay_received', 'gear')

		const retired = await record('custody.retired', 'custody')
		const listed = await call('GET', 'notifications')

		expect(listed.status).toBe(200)
		expect(listed.body).toMatchObject({
			data: [
				{
					category: 'custody',
					topic: 'custody.stay_received',
				},
			],
			meta: {
				total_items: 1,
			},
		})
		expect((await call('GET', 'notifications/counts')).body).toEqual({
			total: 1,
			unread: 1,
		})

		// The filter reads the category the response names, not the recorded
		// one, and never brings back a topic that left the list.
		for (const [category, total] of [
			[
				'custody',
				1,
			],
			[
				'!custody',
				0,
			],
		] as const) {
			expect(
				(await call('GET', `notifications?category=${category}`)).body?.meta,
			).toMatchObject({
				total_items: total,
			})
			expect(
				(await call('GET', `notifications/counts?category=${category}`)).body
					?.total,
			).toBe(total)
		}

		expect((await call('GET', 'notifications?category=gear')).status).toBe(400)
		expect(
			(await call('POST', `notifications/${retired.notification_id}:mark-read`))
				.status,
		).toBe(404)
	})
})

describe('NotificationRoutesModule — the organization', () => {
	it('lists, counts and marks the session’s organization and the rows of none on a session audience, 404 for another organization', async () => {
		const { call, notifications } = await boot()
		const own = await recordFor(notifications, 'k1', 'console', {
			organization_id: 'org-1',
			user_id: 'usr_carol',
		})

		await recordFor(notifications, 'k2', 'console', {
			organization_id: null,
			user_id: 'usr_carol',
		})

		const other = await recordFor(notifications, 'k3', 'console', {
			organization_id: 'org-2',
			user_id: 'usr_carol',
		})
		const listed = await call(
			'GET',
			'notifications?organization_id=org-2',
			'usr_carol',
			undefined,
			'console',
		)

		expect(listed.status).toBe(200)
		expect(
			((listed.body?.data ?? []) as Record<string, unknown>[]).map(
				(row) => row.organization_id,
			),
		).toEqual([
			null,
			'org-1',
		])
		expect(
			(
				await call(
					'POST',
					`notifications/${other.notification_id}:mark-read`,
					'usr_carol',
					undefined,
					'console',
				)
			).status,
		).toBe(404)
		expect(
			(
				await call(
					'POST',
					`notifications/${own.notification_id}:mark-read`,
					'usr_carol',
					undefined,
					'console',
				)
			).status,
		).toBe(200)
		expect(
			(
				await call(
					'POST',
					'notifications:mark-all-read',
					'usr_carol',
					undefined,
					'console',
				)
			).body,
		).toEqual({
			total: 2,
			unread: 0,
		})
		expect(
			notifications.stores.inbox.records.find(
				(record) => record.notification_id === other.notification_id,
			)?.read_at,
		).toBeNull()
	})

	it('refuses a session outside an organization on a session audience', async () => {
		const { call } = await boot()

		expect(
			(await call('GET', 'notifications', 'usr_dan', undefined, 'console'))
				.status,
		).toBe(403)
		expect(
			(
				await call(
					'GET',
					'notification-alerts',
					'usr_dan',
					undefined,
					'console',
				)
			).status,
		).toBe(403)
	})

	it('filters by ?organization_id= on a query audience, and lists every row without it', async () => {
		const { call, notifications } = await boot()

		await recordFor(notifications, 'k1', 'member', {
			organization_id: 'org-1',
		})
		await recordFor(notifications, 'k2', 'member', {
			organization_id: 'org-2',
		})
		await recordFor(notifications, 'k3', 'member', {
			organization_id: null,
		})

		expect(
			(await call('GET', 'notifications/counts?organization_id=org-2')).body,
		).toEqual({
			total: 2,
			unread: 2,
		})
		expect((await call('GET', 'notifications/counts')).body).toEqual({
			total: 3,
			unread: 3,
		})
		expect(
			(await call('POST', 'notifications:mark-all-read?organization_id=org-1'))
				.body,
		).toEqual({
			total: 2,
			unread: 0,
		})
		expect((await call('GET', 'notifications/counts')).body).toEqual({
			total: 3,
			unread: 1,
		})
	})
})

describe('NotificationRoutesModule — the alerts', () => {
	it('computes the audience’s alerts for the session’s organization: one statement per source, the permitted ones, critical first and the oldest first', async () => {
		const { call, runner } = await boot()

		const listed = await call(
			'GET',
			'notification-alerts',
			'usr_carol',
			undefined,
			'console',
		)

		expect(listed.status).toBe(200)
		expect(runner.scopes).toEqual([
			{
				audience: 'console',
				organization_id: 'org-1',
				user_id: 'usr_carol',
				workspace_id: null,
			},
		])
		expect(listed.body).toEqual({
			data: [
				{
					action: {
						kind: 'open',
						to: '/billing/invoices/inv_2',
					},
					alert_id: 'billing.invoice_past_due:inv_2',
					category: 'billing',
					id: 'billing.invoice_past_due',
					level: 'critical',
					since: '2026-01-02T00:00:00.000Z',
					variables: {
						invoice_number: 'A-2',
					},
				},
				{
					action: {
						kind: 'open',
						to: '/billing/invoices/inv_1',
					},
					alert_id: 'billing.invoice_past_due:inv_1',
					category: 'billing',
					id: 'billing.invoice_past_due',
					level: 'critical',
					since: '2026-01-05T00:00:00.000Z',
					variables: {
						invoice_number: 'A-1',
					},
				},
				{
					action: null,
					alert_id: 'billing.trial_ending:org-1',
					category: 'billing',
					id: 'billing.trial_ending',
					level: 'info',
					since: null,
					variables: {},
				},
			],
			meta: {
				limit: 10,
				page: 1,
				total_items: 3,
				total_pages: 1,
			},
		})

		const second = await call(
			'GET',
			'notification-alerts?limit=1&page=2',
			'usr_carol',
			undefined,
			'console',
		)

		expect(
			(second.body?.data as Record<string, unknown>[] | undefined)?.map(
				(alert) => alert.alert_id,
			),
		).toEqual([
			'billing.invoice_past_due:inv_1',
		])
	})

	it('answers an audience without alerts an empty page', async () => {
		const { call } = await boot()

		expect((await call('GET', 'notification-alerts')).body).toEqual({
			data: [],
			meta: {
				limit: 10,
				page: 1,
				total_items: 0,
				total_pages: 0,
			},
		})
	})
})

describe('NotificationRoutesModule — preferences and devices', () => {
	it('lists and changes the switches, and the mandatory topics apart, refusing one of them', async () => {
		const { call } = await boot()

		const listed = await call('GET', 'notification-preferences')

		expect(listed.status).toBe(200)
		expect(
			((listed.body?.preferences ?? []) as Record<string, unknown>[]).map(
				(entry) => `${entry.category}.${entry.channel}`,
			),
		).toEqual([
			'chat.push',
			'custody.in_app',
			'custody.email',
			'custody.push',
		])
		// The member's always-sent topics: those of every app; the console's
		// invoice is not the member's.
		expect(listed.body?.always).toEqual([
			{
				category: 'iam',
				channels: [
					'email',
					'whatsapp',
				],
				topic: 'iam.code_requested',
			},
		])

		const updated = await call('PATCH', 'notification-preferences', 'usr_ana', {
			preferences: [
				{
					category: 'chat',
					channel: 'push',
					enabled: false,
				},
			],
		})

		expect(updated.status).toBe(200)
		expect(updated.body?.preferences).toContainEqual({
			category: 'chat',
			channel: 'push',
			enabled: false,
		})
		expect(updated.body?.always).toEqual(listed.body?.always)

		const locked = await call('PATCH', 'notification-preferences', 'usr_ana', {
			preferences: [
				{
					category: 'iam',
					channel: 'email',
					enabled: false,
				},
			],
		})

		expect(locked.status).toBe(400)
		expect(locked.body?.code).toBe('notifications.preference_invalid')

		// Another app's mandatory topic is no switch of this one either.
		const foreign = await call('PATCH', 'notification-preferences', 'usr_ana', {
			preferences: [
				{
					category: 'billing',
					channel: 'in_app',
					enabled: false,
				},
			],
		})

		expect(foreign.status).toBe(400)
		expect(foreign.body?.code).toBe('notifications.preference_invalid')
	})

	it('offers the team topics the session holds the permission of, and saves a switch it no longer does', async () => {
		const teamTopic = (id: string, permission: string, mandatory: boolean) =>
			defineTopic({
				audience: 'console',
				category: permission.includes('invoice') ? 'invoice' : 'payment',
				channels: {
					inApp: true,
				},
				id,
				mandatory,
				payload: z.object({}),
				permission,
				recipients: 'team',
			})
		// Carol holds console:invoice.read, and no console:payment.read.
		const { call } = await boot(ROUTES, [
			teamTopic('invoice.contested', 'console:invoice.read', false),
			teamTopic('invoice.disputed', 'console:invoice.read', true),
			teamTopic('payment.received', 'console:payment.read', false),
			teamTopic('payment.failed', 'console:payment.read', true),
		])
		const asCarol = (method: string, body?: unknown) =>
			call(method, 'notification-preferences', 'usr_carol', body, 'console')
		const offered = {
			body: {
				always: [
					{
						category: 'invoice',
						channels: [
							'in_app',
						],
						topic: 'invoice.disputed',
					},
				],
				preferences: [
					{
						category: 'invoice',
						channel: 'in_app',
						enabled: true,
					},
				],
			},
			status: 200,
		}

		expect(await asCarol('GET')).toEqual(offered)
		expect(
			await asCarol('PATCH', {
				preferences: [
					{
						category: 'payment',
						channel: 'in_app',
						enabled: false,
					},
				],
			}),
		).toEqual(offered)
	})

	it('keeps the switches of the session’s organization apart from another’s and from the member app’s', async () => {
		const { call } = await boot()
		const carol = PROFILES.carol as AccessProfile
		const chatPush = async () => {
			const { body } = await call(
				'GET',
				'notification-preferences',
				'usr_carol',
				undefined,
				'console',
			)

			const switches = (body?.preferences ?? []) as {
				category: string
				enabled: boolean
			}[]

			return switches.find(({ category }) => category === 'chat')?.enabled
		}

		await call(
			'PATCH',
			'notification-preferences',
			'usr_carol',
			{
				preferences: [
					{
						category: 'chat',
						channel: 'push',
						enabled: false,
					},
				],
			},
			'console',
		)

		expect(await chatPush()).toBe(false)

		PROFILES.carol = {
			...carol,
			organization_id: 'org-2',
		}

		try {
			expect(await chatPush()).toBe(true)
		} finally {
			PROFILES.carol = carol
		}
	})

	it('stores the app and the session a device was registered from', async () => {
		const { call, notifications } = await boot()

		for (const [audience, userId] of [
			[
				'member',
				'usr_ana',
			],
			[
				'console',
				'usr_carol',
			],
		] as const) {
			await call(
				'POST',
				'notification-push-devices',
				userId,
				{
					platform: 'fcm',
					token: `token-${audience}`,
				},
				audience,
			)
		}

		expect(
			notifications.stores.pushDevices.devices.map(
				({ audience, session_id, token }) => ({
					audience,
					session_id,
					token,
				}),
			),
		).toEqual([
			{
				audience: 'member',
				session_id: 'ses_ana',
				token: 'token-member',
			},
			{
				audience: 'console',
				session_id: null,
				token: 'token-console',
			},
		])
	})

	it('registers a device without answering its token, and revokes it', async () => {
		const { call } = await boot()

		const registered = await call(
			'POST',
			'notification-push-devices',
			'usr_ana',
			{
				platform: 'apns',
				token: 'a1b2c3',
			},
		)

		expect(registered.status).toBe(201)
		expect(registered.body).toEqual({
			created_at: '2026-01-01T00:00:00.000Z',
			invalidated_at: null,
			platform: 'apns',
			push_device_id: 'push-device-1',
			revoked_at: null,
		})
		expect(
			(await call('POST', 'notification-push-devices/push-device-1:revoke'))
				.body?.revoked_at,
		).toBe('2026-01-01T00:00:00.000Z')
		expect(
			(await call('POST', 'notification-push-devices/push-device-9:revoke'))
				.status,
		).toBe(404)
	})
})

describe('NotificationRoutesModule — the contract', () => {
	it('finds no drift between the contract and the document Server.create serves', async () => {
		const notifications = createNotificationsTestingModule({
			alertQueryRunner: new BillingAlertRunner(),
			alertSources: [
				billingAlertSource,
			],
			recipients: fixtureDirectory,
			topics: fixtureTopicList,
		})

		@Module({
			imports: [
				AccessModule.register(ACCESS),
				notifications.module,
				NotificationRoutesModule.register(CLOSED_ROUTES),
			],
		})
		class ApiModule {}

		app = (await Server.create(ApiModule, {
			description: 'Notifications',
			port: 0,
			projects: [
				{
					name: 'console',
					prefix: 'console',
					title: 'console',
				},
				{
					name: 'member',
					prefix: 'member',
					title: 'member',
				},
			],
			title: 'Acme',
		})) as INestApplication

		const url = await app.getUrl()
		const documentOf = async (audience: string) =>
			(await (await fetch(`${url}/api/v1/${audience}/openapi`)).json()) as {
				paths: Record<string, unknown>
			}
		const real = {
			console: await documentOf('console'),
			member: await documentOf('member'),
		}
		const contract = defineContract({
			access: ACCESS_AUDIENCES,
			routes: notificationRoutes(CLOSED_ROUTES),
			title: 'Acme',
		})

		expect(Object.keys(real.member.paths).length).toBe(11)
		expect(Object.keys(real.console.paths).length).toBe(11)
		expect(diffContract(contract, real as never)).toEqual([])
	})
})
