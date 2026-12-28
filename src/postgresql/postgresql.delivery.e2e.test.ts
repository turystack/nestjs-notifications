import 'reflect-metadata'

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { Inject, Injectable } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import {
	DatabaseModule,
	DatabaseService,
	defineDatabaseSchema,
	Transactional,
} from '@turystack/nestjs-database'
import { schemaStatements } from '@turystack/nestjs-database/testing'
import { eventOutboxTables } from '@turystack/nestjs-events/outbox'
import {
	PublisherModule,
	PublisherService,
} from '@turystack/nestjs-events/publisher'
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest'
import { z } from 'zod'

import {
	type NotificationRequest,
	NotificationRequested,
} from '@/notification.event.js'
import { NotificationService } from '@/notification.service.js'
import {
	NOTIFICATION_DELIVERY_STORE,
	NOTIFICATION_INBOX_STORE,
} from '@/notifications.constants.js'
import { ana, bia, stayReceived } from '@/notifications.fixture.js'
import { NotificationsSenderModule } from '@/notifications-sender.module.js'
import { createNotificationsTestingModule } from '@/testing.js'

import { MemoryEmailTransport } from '@/email/transports/memory.transport.js'
import { notificationTables } from '@/postgresql/notification.tables.js'
import { E2E_DATABASE_URL } from '@/postgresql/postgresql.e2e.fixture.js'
import { NotificationsPostgresqlModule } from '@/postgresql/postgresql.providers.js'
import { defineTopic } from '@/topic/topic.define.js'

/**
 * A notification on a real PostgreSQL, whole: asked for inside a use-case's
 * transaction, and delivered by workers with a connection pool each. Only
 * EventBridge — a server of this file — and the e-mail provider are replaced.
 */
/** The entries the bus took, by identifier. */
const bus: string[] = []

/**
 * Stands for EventBridge. The environment names this address and made-up
 * keys, and hides the machine's own AWS files: with them in reach, a test
 * that missed its fake would publish on a real account.
 */
const eventBridge = createServer((request, response) => {
	const chunks: Buffer[] = []

	request.on('data', (chunk: Buffer) => chunks.push(chunk))
	request.on('end', () => {
		const { Entries } = JSON.parse(Buffer.concat(chunks).toString()) as {
			Entries: {
				Detail: string
			}[]
		}

		bus.push(...Entries.map(({ Detail }) => Detail))
		response.setHeader('content-type', 'application/x-amz-json-1.1')
		response.end(
			JSON.stringify({
				Entries: Entries.map((_, index) => ({
					EventId: `event-${index}`,
				})),
				FailedEntryCount: 0,
			}),
		)
	})
})

const databaseSchema = defineDatabaseSchema((schema) => ({
	...eventOutboxTables(schema),
	...notificationTables(schema),
}))

const TABLES = [
	'outbox_event',
	'notification',
	'notification_delivery',
	'notification_preference',
	'notification_push_device',
]

const stayReturned = defineTopic({
	audience: 'member',
	category: 'custody',
	channels: {
		inApp: true,
	},
	id: 'custody.stay_returned',
	payload: z.object({}),
	recipients: 'listed',
})

@Injectable()
class CloseStayUseCase {
	constructor(
		@Inject(NotificationService)
		private readonly notificationService: NotificationService,
	) {}

	/** One record, two notices of it: the gear received and the stay returned. */
	@Transactional()
	async execute(custody_stay_id: string, fails = false): Promise<void> {
		this.notificationService.send(stayReceived, {
			identifier: custody_stay_id,
			payload: {
				custody_stay_id,
				gear_name: 'Bike 12m',
			},
			recipient_user_ids: [
				ana.user_id,
			],
		})
		this.notificationService.send(stayReturned, {
			identifier: custody_stay_id,
			payload: {},
			recipient_user_ids: [
				bia.user_id,
			],
		})

		if (fails) {
			throw new Error('the stay was already closed')
		}
	}
}

const databaseModule = () =>
	DatabaseModule.register({
		adapter: 'postgresql',
		postgresql: {
			url: E2E_DATABASE_URL,
		},
		schemaResolver: databaseSchema,
	})

let api: TestingModule
let first: TestingModule
let second: TestingModule

type Row = Record<string, unknown>

async function rows(query: string): Promise<Row[]> {
	const raw = first.get(DatabaseService).raw as unknown as {
		execute(query: string): Promise<{
			rows: Row[]
		}>
	}

	return (await raw.execute(query)).rows
}

const startWorker = async () =>
	(
		await Test.createTestingModule({
			imports: [
				databaseModule(),
				NotificationsPostgresqlModule.register(),
			],
		}).compile()
	).init()

beforeAll(async () => {
	await new Promise<void>((resolve) => {
		eventBridge.listen(0, '127.0.0.1', resolve)
	})
	for (const [name, value] of Object.entries({
		AWS_ACCESS_KEY_ID: 'test',
		AWS_CONFIG_FILE: '/dev/null',
		AWS_ENDPOINT_URL: `http://127.0.0.1:${(eventBridge.address() as AddressInfo).port}`,
		AWS_PROFILE: undefined,
		AWS_REGION: 'us-east-1',
		AWS_SECRET_ACCESS_KEY: 'test',
		AWS_SESSION_TOKEN: undefined,
		AWS_SHARED_CREDENTIALS_FILE: '/dev/null',
		EVENT_BUS_NAME: 'dev-acme-bus',
	})) {
		vi.stubEnv(name, value)
	}
	first = await startWorker()
	second = await startWorker()
	await rows(`drop table if exists ${TABLES.join(', ')}`)

	for (const statement of schemaStatements(databaseSchema)) {
		await rows(statement)
	}
	api = await (
		await Test.createTestingModule({
			imports: [
				databaseModule(),
				PublisherModule.register({
					project: 'acme',
				}),
				NotificationsSenderModule.forRoot({
					topics: [
						stayReceived,
						stayReturned,
					],
				}),
			],
			providers: [
				CloseStayUseCase,
			],
		}).compile()
	).init()
}, 30_000)

beforeEach(async () => {
	bus.length = 0
	await rows(`truncate ${TABLES.join(', ')}`)
})

afterAll(async () => {
	await rows(`drop table if exists ${TABLES.join(', ')}`)
	await api?.close()
	await first?.close()
	await second?.close()
	eventBridge.close()
	vi.unstubAllEnvs()
})

describe('asked for in a use-case’s transaction', () => {
	const identifiers = async () =>
		rows(
			"select identifier, detail like '%fact_identifier%' as keeps_the_fact from outbox_event order by identifier",
		)

	it('writes the two topics of one record as two events, and a retry as none', async () => {
		const useCase = api.get(CloseStayUseCase)

		await useCase.execute('cst_1')
		await useCase.execute('cst_1')
		await api.get(PublisherService).flush()

		expect(await identifiers()).toEqual([
			{
				identifier: 'custody.stay_received:cst_1',
				keeps_the_fact: true,
			},
			{
				identifier: 'custody.stay_returned:cst_1',
				keeps_the_fact: true,
			},
		])
		expect(bus).toHaveLength(2)
	})

	it('asks for nothing when the transaction rolls back', async () => {
		await expect(
			api.get(CloseStayUseCase).execute('cst_1', true),
		).rejects.toThrow('already closed')

		expect(await identifiers()).toEqual([])
		expect(bus).toEqual([])
	})
})

describe('delivered by workers with a pool each', () => {
	/** A worker on its own database connections, all on one e-mail provider. */
	function worker(
		app: TestingModule,
		transport: MemoryEmailTransport,
		users = [
			ana,
		],
	) {
		return createNotificationsTestingModule({
			clock: () => new Date(),
			recipients: {
				users,
			},
			stores: {
				deliveries: app.get(NOTIFICATION_DELIVERY_STORE),
				inbox: app.get(NOTIFICATION_INBOX_STORE),
			},
			topics: [
				stayReceived,
			],
			transport,
		})
	}

	function request(user_ids: string[]): NotificationRequest {
		return NotificationRequested.schema.parse({
			fact_identifier: 'cst_1',
			identifier: 'custody.stay_received:cst_1',
			payload: {
				custody_stay_id: 'cst_1',
				gear_name: 'Bike 12m',
			},
			recipients: {
				contacts: [],
				kind: 'people',
				user_ids,
			},
			topic: stayReceived.id,
			workspace_id: null,
		})
	}

	it('sends one e-mail and keeps one row when two take the same message at once', async () => {
		const provider = new MemoryEmailTransport()

		await Promise.allSettled(
			[
				first,
				second,
			].map((app) =>
				worker(app, provider).pipeline.process(
					request([
						ana.user_id,
					]),
				),
			),
		)

		expect(provider.sent).toHaveLength(1)
		expect(await rows('select user_id from notification')).toEqual([
			{
				user_id: ana.user_id,
			},
		])
		expect(
			await rows('select status, attempts from notification_delivery'),
		).toEqual([
			{
				attempts: 1,
				status: 'sent',
			},
		])
	})

	it('reaches five thousand people once each, though a worker stopped halfway', async () => {
		const people = Array.from(
			{
				length: 5_000,
			},
			(_, index) => ({
				...ana,
				email: `person-${index}@acme.com`,
				user_id: `usr_${index}`,
			}),
		)
		const everyone = request(people.map((person) => person.user_id))
		const provider = new MemoryEmailTransport()
		const stopped = worker(first, provider, people)
		const record = stopped.stores.realtime

		// The process ends at the 2,500th person: nothing after it runs.
		let reached = 0

		vi.spyOn(record, 'publish').mockImplementation(() => {
			reached += 1

			return reached === 2_500
				? new Promise(() => undefined)
				: Promise.resolve()
		})
		void stopped.pipeline.process(everyone)
		await vi.waitUntil(() => reached === 2_500, {
			timeout: 60_000,
		})
		expect(provider.sent.length).toBeLessThan(2_500)

		await worker(second, provider, people).pipeline.process(everyone)

		const addresses = provider.sent.flatMap(({ to }) => to)

		expect(addresses).toHaveLength(5_000)
		expect(new Set(addresses).size).toBe(5_000)
		expect(
			await rows(
				'select count(*)::int as total, count(distinct user_id)::int as people from notification',
			),
		).toEqual([
			{
				people: 5_000,
				total: 5_000,
			},
		])
	}, 120_000)
})
