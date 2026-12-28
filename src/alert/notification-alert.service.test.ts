import { Test } from '@nestjs/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { resetNotificationsArchitecture } from '@/architecture.js'
import { NotificationAlertInvalidError } from '@/notifications.errors.js'
import { createNotificationsTestingModule } from '@/testing.js'

import {
	defineNotificationAlert,
	defineNotificationAlertSource,
	type NotificationAlertQuery,
	type NotificationAlertScope,
	type NotificationAlertSource,
} from '@/alert/alert.define.js'
import type {
	NotificationAlertQueryRunner,
	NotificationAlertRow,
} from '@/alert/alert.query-runner.js'
import { NotificationAlertService } from '@/alert/notification-alert.service.js'

afterEach(() => {
	resetNotificationsArchitecture()
})

/** A statement as the fake runner reads it: which source, for which scope. */
type FakeQuery = NotificationAlertQuery & {
	scope: NotificationAlertScope
	source: string
}

function queryOf(source: string) {
	return (scope: NotificationAlertScope): NotificationAlertQuery =>
		({
			getSQL: () => undefined,
			scope,
			source,
		}) as FakeQuery
}

/**
 * Answers each source's rows; `hold` keeps every statement pending until
 * `release()`, to see which ran at once.
 */
class FakeRunner implements NotificationAlertQueryRunner {
	readonly executed: FakeQuery[] = []
	private readonly _pending: (() => void)[] = []

	constructor(
		private readonly _rows: Record<
			string,
			readonly NotificationAlertRow[] | Error
		>,
		private readonly _hold = false,
	) {}

	async execute(query: NotificationAlertQuery) {
		const fake = query as FakeQuery

		this.executed.push(fake)

		if (this._hold) {
			await new Promise<void>((resolve) => this._pending.push(resolve))
		}

		const rows = this._rows[fake.source] ?? []

		if (rows instanceof Error) {
			throw rows
		}

		return rows
	}

	release(): void {
		for (const resolve of this._pending.splice(0)) {
			resolve()
		}
	}
}

function alerts() {
	const invoicePastDue = defineNotificationAlert({
		action: {
			kind: 'open',
			to: (alert) => `/invoices/${alert.subject_id}`,
		},
		audience: 'console',
		category: 'billing',
		id: 'billing.invoice_past_due',
		level: 'critical',
		permission: 'console:invoice.read',
		variables: z.object({
			number: z.string(),
		}),
	})
	const trialEnding = defineNotificationAlert({
		audience: 'console',
		category: 'billing',
		id: 'billing.trial_ending',
		level: 'info',
		variables: z.object({}),
	})
	const stayWaiting = defineNotificationAlert({
		audience: 'console',
		category: 'custody',
		id: 'custody.stay_waiting',
		level: 'warning',
		variables: z.object({
			gear_name: z.string(),
		}),
	})
	const memberDocument = defineNotificationAlert({
		audience: 'member',
		category: 'custody',
		id: 'custody.document_expiring',
		level: 'warning',
		variables: z.object({}),
	})

	return {
		billing: defineNotificationAlertSource({
			alerts: [
				invoicePastDue,
				trialEnding,
			],
			query: queryOf('billing'),
		}),
		custody: defineNotificationAlertSource({
			alerts: [
				stayWaiting,
				memberDocument,
			],
			query: queryOf('custody'),
		}),
	}
}

const ROWS: Record<string, readonly NotificationAlertRow[]> = {
	billing: [
		{
			alert_id: 'billing.trial_ending',
			since: null,
			subject_id: 'org_1',
			variables: {},
		},
		{
			alert_id: 'billing.invoice_past_due',
			since: new Date('2026-01-05T00:00:00.000Z'),
			subject_id: 'inv_1',
			variables: {
				number: 'A-1',
			},
		},
		{
			alert_id: 'billing.invoice_past_due',
			since: new Date('2026-01-02T00:00:00.000Z'),
			subject_id: 'inv_2',
			variables: {
				number: 'A-2',
			},
		},
	],
	custody: [
		{
			alert_id: 'custody.stay_waiting',
			since: new Date('2026-01-01T00:00:00.000Z'),
			subject_id: 'cst_1',
			variables: {
				gear_name: 'Bike 12m',
			},
		},
		{
			alert_id: 'custody.document_expiring',
			since: null,
			subject_id: 'doc_1',
			variables: {},
		},
	],
}

async function setup(
	runner: NotificationAlertQueryRunner | undefined,
	rows: Record<'billing' | 'custody', NotificationAlertSource> = alerts(),
) {
	const notifications = createNotificationsTestingModule({
		...(runner && {
			alertQueryRunner: runner,
		}),
		alertSources: [
			rows.billing,
			rows.custody,
		],
	})
	const moduleRef = await Test.createTestingModule({
		imports: [
			notifications.module,
		],
	}).compile()

	return moduleRef
}

const SCOPE = {
	audience: 'console',
	organization_id: 'org_1',
	user_id: 'usr_ana',
	workspace_id: 'wsp_1',
}

describe('NotificationAlertService.list', () => {
	it('runs each source’s statement once, with the scope, and answers critical → warning → info, the oldest first', async () => {
		const runner = new FakeRunner(ROWS)
		const service = (await setup(runner)).get(NotificationAlertService)

		const listed = await service.list(SCOPE)

		expect(
			runner.executed.map((query) => [
				query.source,
				query.scope,
			]),
		).toEqual([
			[
				'billing',
				SCOPE,
			],
			[
				'custody',
				SCOPE,
			],
		])
		expect(listed).toEqual([
			{
				action: {
					kind: 'open',
					to: '/invoices/inv_2',
				},
				alert_id: 'billing.invoice_past_due:inv_2',
				category: 'billing',
				id: 'billing.invoice_past_due',
				level: 'critical',
				since: new Date('2026-01-02T00:00:00.000Z'),
				variables: {
					number: 'A-2',
				},
			},
			expect.objectContaining({
				alert_id: 'billing.invoice_past_due:inv_1',
			}),
			{
				action: null,
				alert_id: 'custody.stay_waiting:cst_1',
				category: 'custody',
				id: 'custody.stay_waiting',
				level: 'warning',
				since: new Date('2026-01-01T00:00:00.000Z'),
				variables: {
					gear_name: 'Bike 12m',
				},
			},
			expect.objectContaining({
				alert_id: 'billing.trial_ending:org_1',
				since: null,
			}),
		])
	})

	it('runs every source at once: each statement starts before any answers', async () => {
		const runner = new FakeRunner(ROWS, true)
		const service = (await setup(runner)).get(NotificationAlertService)

		const listing = service.list(SCOPE)

		await new Promise((resolve) => setImmediate(resolve))

		expect(runner.executed.map((query) => query.source)).toEqual([
			'billing',
			'custody',
		])

		runner.release()

		expect(await listing).toHaveLength(4)
	})

	it('answers only the audience’s alerts and those the reader may see, and runs no source with none of them', async () => {
		const runner = new FakeRunner(ROWS)
		const service = (await setup(runner)).get(NotificationAlertService)
		const asked: string[] = []

		const listed = await service.list({
			...SCOPE,
			can: (permission) => {
				asked.push(permission)

				return false
			},
		})

		expect(listed.map((item) => item.id)).toEqual([
			'custody.stay_waiting',
			'billing.trial_ending',
		])
		expect(asked).toContain('console:invoice.read')

		const member = new FakeRunner(ROWS)
		const memberService = (await setup(member)).get(NotificationAlertService)

		expect(
			(
				await memberService.list({
					...SCOPE,
					audience: 'member',
					organization_id: null,
				})
			).map((item) => item.alert_id),
		).toEqual([
			'custody.document_expiring:doc_1',
		])
		expect(member.executed.map((query) => query.source)).toEqual([
			'custody',
		])
	})

	it('answers nothing, running nothing, for an audience without alerts', async () => {
		const runner = new FakeRunner(ROWS)
		const service = (await setup(runner)).get(NotificationAlertService)

		expect(
			await service.list({
				...SCOPE,
				audience: 'partner',
			}),
		).toEqual([])
		expect(runner.executed).toEqual([])
	})

	it('fails the whole list when one statement fails', async () => {
		const failure = new Error('relation "invoice" does not exist')
		const runner = new FakeRunner({
			...ROWS,
			billing: failure,
		})
		const service = (await setup(runner)).get(NotificationAlertService)

		await expect(service.list(SCOPE)).rejects.toBe(failure)
	})

	it('fails the whole list on a row naming an alert its source does not list', async () => {
		const runner = new FakeRunner({
			...ROWS,
			custody: [
				{
					alert_id: 'billing.invoice_past_due',
					since: null,
					subject_id: 'inv_9',
					variables: {
						number: 'A-9',
					},
				},
			],
		})
		const service = (await setup(runner)).get(NotificationAlertService)

		await expect(service.list(SCOPE)).rejects.toMatchObject({
			alert:
				'custody.stay_waiting+custody.document_expiring:billing.invoice_past_due',
			code: 'notifications.alert_invalid',
			reason: 'alert_unknown',
		})
	})

	it('fails the whole list on variables the alert’s schema refuses, a blank subject or a since that is no instant', async () => {
		const cases: [
			NotificationAlertRow,
			string,
		][] = [
			[
				{
					alert_id: 'custody.stay_waiting',
					since: null,
					subject_id: 'cst_1',
					variables: {
						gear_name: 12,
					},
				},
				'variables_invalid',
			],
			[
				{
					alert_id: 'custody.stay_waiting',
					since: null,
					subject_id: '',
					variables: {
						gear_name: 'Bike',
					},
				},
				'subject_invalid',
			],
			[
				{
					alert_id: 'custody.stay_waiting',
					since: 'yesterday',
					subject_id: 'cst_1',
					variables: {
						gear_name: 'Bike',
					},
				},
				'since_invalid',
			],
		]

		for (const [row, reason] of cases) {
			resetNotificationsArchitecture()

			const service = (
				await setup(
					new FakeRunner({
						custody: [
							row,
						],
					}),
				)
			).get(NotificationAlertService)
			const failure = await service.list(SCOPE).catch((error) => error)

			expect(failure).toBeInstanceOf(NotificationAlertInvalidError)
			expect(failure).toMatchObject({
				alert: 'custody.stay_waiting',
				reason,
			})
		}
	})

	it('keeps one item per alert and subject', async () => {
		const row = ROWS.custody?.[0] as NotificationAlertRow
		const service = (
			await setup(
				new FakeRunner({
					custody: [
						row,
						row,
					],
				}),
			)
		).get(NotificationAlertService)

		expect(await service.list(SCOPE)).toHaveLength(1)
	})
})

describe('NotificationAlertService with several audiences and levels from the rows', () => {
	function escalating() {
		const invoiceOpen = defineNotificationAlert({
			audiences: [
				'console',
				'management',
			],
			category: 'billing',
			id: 'billing.invoice_open',
			level: 'warning',
			variables: z.object({}),
		})
		const stayWaiting = defineNotificationAlert({
			audience: 'member',
			category: 'custody',
			id: 'custody.stay_waiting',
			variables: z.object({}),
		})

		return {
			billing: defineNotificationAlertSource({
				alerts: [
					invoiceOpen,
				],
				query: queryOf('billing'),
			}),
			custody: defineNotificationAlertSource({
				alerts: [
					stayWaiting,
				],
				query: queryOf('custody'),
			}),
		}
	}

	const OPEN_ROWS: readonly NotificationAlertRow[] = [
		{
			alert_id: 'billing.invoice_open',
			level: null,
			since: new Date('2026-01-01T00:00:00.000Z'),
			subject_id: 'inv_1',
			variables: {},
		},
		{
			alert_id: 'billing.invoice_open',
			level: 'critical',
			since: new Date('2026-01-03T00:00:00.000Z'),
			subject_id: 'inv_2',
			variables: {},
		},
	]

	it('answers the same id to each of its apps, the scope naming which one asks', async () => {
		for (const audience of [
			'console',
			'management',
		]) {
			resetNotificationsArchitecture()

			const runner = new FakeRunner({
				billing: OPEN_ROWS,
			})
			const service = (await setup(runner, escalating())).get(
				NotificationAlertService,
			)

			expect(
				(
					await service.list({
						...SCOPE,
						audience,
					})
				).map((item) => item.alert_id),
			).toEqual([
				'billing.invoice_open:inv_2',
				'billing.invoice_open:inv_1',
			])
			expect(runner.executed.map((query) => query.scope.audience)).toEqual([
				audience,
			])
		}
	})

	it('takes a row’s level over the default, and the default for a row without one', async () => {
		const service = (
			await setup(
				new FakeRunner({
					billing: OPEN_ROWS,
				}),
				escalating(),
			)
		).get(NotificationAlertService)

		expect(
			(await service.list(SCOPE)).map((item) => [
				item.alert_id,
				item.level,
			]),
		).toEqual([
			[
				'billing.invoice_open:inv_2',
				'critical',
			],
			[
				'billing.invoice_open:inv_1',
				'warning',
			],
		])
	})

	it('fails the list on a level out of the closed set, or none for an alert without a default', async () => {
		const cases: [
			string,
			NotificationAlertRow,
			string,
			string,
		][] = [
			[
				'console',
				{
					...(OPEN_ROWS[0] as NotificationAlertRow),
					level: 'urgent',
				},
				'billing.invoice_open',
				'level_invalid',
			],
			[
				'member',
				{
					alert_id: 'custody.stay_waiting',
					since: null,
					subject_id: 'cst_1',
					variables: {},
				},
				'custody.stay_waiting',
				'level_missing',
			],
		]

		for (const [audience, row, alert, reason] of cases) {
			resetNotificationsArchitecture()

			const service = (
				await setup(
					new FakeRunner({
						billing: [
							row,
						],
						custody: [
							row,
						],
					}),
					escalating(),
				)
			).get(NotificationAlertService)
			const failure = await service
				.list({
					...SCOPE,
					audience,
				})
				.catch((error) => error)

			expect(failure).toBeInstanceOf(NotificationAlertInvalidError)
			expect(failure).toMatchObject({
				alert,
				reason,
			})
		}
	})
})

describe('NotificationAlertService with one id for the team and another for the person', () => {
	it('reads each row against the definition of the app asking', async () => {
		const team = defineNotificationAlert({
			audiences: [
				'console',
				'management',
			],
			category: 'billing',
			id: 'billing.subscription_past_due',
			level: 'warning',
			variables: z.object({
				buyer_name: z.string(),
			}),
		})
		const member = defineNotificationAlert({
			audience: 'member',
			category: 'billing',
			id: 'billing.subscription_past_due',
			level: 'warning',
			variables: z.object({
				organization_name: z.string(),
			}),
		})
		const source = defineNotificationAlertSource({
			alerts: [
				team,
				member,
			],
			query: queryOf('billing'),
		})
		const rows: Record<string, NotificationAlertRow[]> = {
			billing: [
				{
					alert_id: 'billing.subscription_past_due',
					since: null,
					subject_id: 'sub_1',
					variables: {
						buyer_name: 'Ana',
					},
				},
			],
		}
		const listOf = async (audience: string) => {
			const moduleRef = await Test.createTestingModule({
				imports: [
					createNotificationsTestingModule({
						alertQueryRunner: new FakeRunner(rows),
						alertSources: [
							source,
						],
					}).module,
				],
			}).compile()

			return moduleRef.get(NotificationAlertService).list({
				...SCOPE,
				audience,
			})
		}

		expect((await listOf('management')).map((item) => item.variables)).toEqual([
			{
				buyer_name: 'Ana',
			},
		])

		const failure = await listOf('member').catch((error) => error)

		expect(failure).toMatchObject({
			alert: 'billing.subscription_past_due',
			reason: 'variables_invalid',
		})
	})
})

describe('NotificationAlertService at boot', () => {
	it('fails the boot when alert sources are registered and nothing runs them', async () => {
		const moduleRef = await setup(undefined)

		await expect(moduleRef.createNestApplication().init()).rejects.toThrow(
			/nothing runs them — import NotificationsPostgresqlModule/,
		)
	})

	it('boots with a runner', async () => {
		const moduleRef = await setup(new FakeRunner(ROWS))
		const app = moduleRef.createNestApplication({
			logger: false,
		})

		await expect(app.init()).resolves.toBe(app)
		await app.close()
	})
})
