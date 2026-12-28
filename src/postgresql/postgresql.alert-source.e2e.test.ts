import 'reflect-metadata'

import { Test, type TestingModule } from '@nestjs/testing'
import {
	DatabaseModule,
	DatabaseService,
	defineDatabaseSchema,
} from '@turystack/nestjs-database'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { NOTIFICATION_ALERT_QUERY_RUNNER } from '@/notifications.constants.js'
import { createNotificationsTestingModule } from '@/testing.js'

import {
	defineNotificationAlert,
	defineNotificationAlertSource,
} from '@/alert/alert.define.js'
import type { NotificationAlertQueryRunner } from '@/alert/alert.query-runner.js'
import { NotificationAlertService } from '@/alert/notification-alert.service.js'
import { notificationTables } from '@/postgresql/notification.tables.js'
import { E2E_DATABASE_URL } from '@/postgresql/postgresql.e2e.fixture.js'
import { NotificationsPostgresqlModule } from '@/postgresql/postgresql.providers.js'

/**
 * No mocks: a sample domain's alert source — one statement, two alert
 * kinds `union all`ed — run on a real Postgres at `TEST_DATABASE_URL`
 * through `NotificationsPostgresqlModule`'s runner. Skipped without a
 * server. Every project source deserves the same test.
 */

const invoicePastDue = defineNotificationAlert({
	action: {
		kind: 'open',
		to: (alert) => `/billing/invoices/${alert.subject_id}`,
	},
	audiences: [
		'console',
		'management',
	],
	category: 'billing',
	id: 'billing.invoice_past_due',
	level: 'warning',
	variables: z.object({
		amount: z.number(),
		invoice_number: z.string(),
	}),
})

const invoiceDraftStale = defineNotificationAlert({
	audience: 'console',
	category: 'billing',
	id: 'billing.invoice_draft_stale',
	level: 'warning',
	variables: z.object({
		invoice_number: z.string(),
	}),
})

const billingAlertSource = defineNotificationAlertSource({
	alerts: [
		invoicePastDue,
		invoiceDraftStale,
	],
	id: 'billing',
	query: (scope) => sql`
		select 'billing.invoice_past_due' as alert_id,
		       invoice_id as subject_id,
		       due_at as since,
		       case when amount_due >= 10000 then 'critical' end as level,
		       jsonb_build_object('invoice_number', number, 'amount', amount_due) as variables
		  from alert_sample_invoice
		 where organization_id = ${scope.organization_id}
		   and status = 'open'
		   and due_at < now()
		union all
		select 'billing.invoice_draft_stale',
		       invoice_id,
		       null,
		       null,
		       jsonb_build_object('invoice_number', number)
		  from alert_sample_invoice
		 where organization_id = ${scope.organization_id}
		   and status = 'draft'
		   and ${scope.audience}::text = 'console'
	`,
})

type RawClient = {
	execute(query: string): Promise<unknown>
}

let database: TestingModule
let service: NotificationAlertService
let raw: RawClient

beforeAll(async () => {
	database = await Test.createTestingModule({
		imports: [
			DatabaseModule.register({
				adapter: 'postgresql',
				postgresql: {
					url: E2E_DATABASE_URL,
				},
				schemaResolver: defineDatabaseSchema((schema) => ({
					...notificationTables(schema),
				})),
			}),
			NotificationsPostgresqlModule.register(),
		],
	}).compile()
	await database.init()
	raw = database.get(DatabaseService).raw as unknown as RawClient

	await raw.execute('drop table if exists alert_sample_invoice')
	await raw.execute(`
		create table alert_sample_invoice (
			invoice_id text primary key,
			organization_id text not null,
			number text not null,
			amount_due integer not null,
			status text not null,
			due_at timestamp with time zone not null
		);
		insert into alert_sample_invoice values
			('inv_1', 'org_1', 'A-1', 12900, 'open', '2026-01-05T00:00:00Z'),
			('inv_2', 'org_1', 'A-2', 4500, 'open', '2026-01-02T00:00:00Z'),
			('inv_3', 'org_1', 'A-3', 100, 'draft', '2026-01-01T00:00:00Z'),
			('inv_4', 'org_2', 'B-1', 100, 'open', '2026-01-01T00:00:00Z'),
			('inv_5', 'org_1', 'A-5', 100, 'open', '2999-01-01T00:00:00Z');
	`)

	const notifications = createNotificationsTestingModule({
		alertQueryRunner: database.get<NotificationAlertQueryRunner>(
			NOTIFICATION_ALERT_QUERY_RUNNER,
		),
		alertSources: [
			billingAlertSource,
		],
	})
	const moduleRef = await Test.createTestingModule({
		imports: [
			notifications.module,
		],
	}).compile()

	service = moduleRef.get(NotificationAlertService)
})

afterAll(async () => {
	await raw?.execute('drop table if exists alert_sample_invoice')
	await database?.close()
})

const scope = (organizationId: string, audience = 'console') => ({
	audience,
	organization_id: organizationId,
	user_id: 'usr_ana',
})

describe('an alert source on a real server', () => {
	it('answers the organization’s open items of every alert of the source, in order', async () => {
		expect(await service.list(scope('org_1'))).toEqual([
			expect.objectContaining({
				alert_id: 'billing.invoice_past_due:inv_1',
				level: 'critical',
				since: new Date('2026-01-05T00:00:00.000Z'),
			}),
			{
				action: {
					kind: 'open',
					to: '/billing/invoices/inv_2',
				},
				alert_id: 'billing.invoice_past_due:inv_2',
				category: 'billing',
				id: 'billing.invoice_past_due',
				level: 'warning',
				since: new Date('2026-01-02T00:00:00.000Z'),
				variables: {
					amount: 4500,
					invoice_number: 'A-2',
				},
			},
			{
				action: null,
				alert_id: 'billing.invoice_draft_stale:inv_3',
				category: 'billing',
				id: 'billing.invoice_draft_stale',
				level: 'warning',
				since: null,
				variables: {
					invoice_number: 'A-3',
				},
			},
		])
	})

	it('answers the same id to another app, which the statement filters by the scope’s audience', async () => {
		expect(
			(await service.list(scope('org_1', 'management'))).map((item) => [
				item.alert_id,
				item.level,
			]),
		).toEqual([
			[
				'billing.invoice_past_due:inv_1',
				'critical',
			],
			[
				'billing.invoice_past_due:inv_2',
				'warning',
			],
		])
	})

	it('binds the scope as parameters: a value shaped like SQL matches nothing', async () => {
		expect(await service.list(scope("org_1' or '1'='1"))).toEqual([])
	})
})
