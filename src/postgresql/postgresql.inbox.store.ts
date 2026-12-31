import { Injectable } from '@nestjs/common'
import { generateId, InjectRepository } from '@turystack/nestjs-database'
import { searchCondition } from '@turystack/nestjs-database/postgresql'
import {
	and,
	count,
	desc,
	eq,
	gt,
	gte,
	inArray,
	isNotNull,
	isNull,
	lt,
	lte,
	notInArray,
	or,
	type SQL,
	sql,
} from 'drizzle-orm'

import { PAYLOAD_ID_PATTERN } from '@/inbox/inbox.filter.js'
import type {
	NotificationInboxCategories,
	NotificationInboxCounts,
	NotificationInboxCountsInput,
	NotificationInboxCountsManyInput,
	NotificationInboxFilter,
	NotificationInboxInstants,
	NotificationInboxListInput,
	NotificationInboxOrganizationCounts,
	NotificationInboxPage,
	NotificationInboxRecord,
	NotificationInboxRecordInput,
	NotificationInboxScope,
	NotificationInboxSearch,
	NotificationInboxStore,
	NotificationInboxTarget,
} from '@/inbox/inbox.store.js'
import {
	NOTIFICATION_ID_PREFIXES,
	NOTIFICATION_TABLE,
} from '@/postgresql/notification.tables.js'
import {
	instantOf,
	type NotificationOperators,
	type NotificationRepository,
	type NotificationWhere,
	optionalInstantOf,
	textOf,
} from '@/postgresql/postgresql.repository.js'

/** The operators of a `where`, for the select that takes no callback. */
const OPERATORS = {
	and,
	desc,
	eq,
	gt,
	gte,
	inArray,
	isNotNull,
	isNull,
	lt,
	lte,
	notInArray,
	or,
	sql,
} as unknown as NotificationOperators

/** A row of `notification`, as the port hands it out. */
function recordOf(row: unknown): NotificationInboxRecord {
	const value = row as Record<string, unknown>

	return {
		actor_user_id: textOf(value.actor_user_id),
		audience: textOf(value.audience),
		category: String(value.category),
		created_at: instantOf(value.created_at),
		dismissed_at: optionalInstantOf(value.dismissed_at),
		key: String(value.key),
		notification_id: String(value.notification_id),
		organization_id: textOf(value.organization_id),
		payload: (typeof value.payload === 'string'
			? JSON.parse(value.payload)
			: value.payload) as Record<string, unknown>,
		read_at: optionalInstantOf(value.read_at),
		topic: String(value.topic),
		user_id: String(value.user_id),
		workspace_id: textOf(value.workspace_id),
	}
}

/**
 * A column of the scope: unset, no condition; `null`, only `null`; a
 * value, that value or `null`.
 */
function nullOr(
	column: unknown,
	scoped: string | null | undefined,
	{ eq, isNull, or }: NotificationOperators,
): unknown {
	if (scoped === undefined) {
		return undefined
	}

	return scoped === null
		? isNull(column)
		: or(isNull(column), eq(column, scoped))
}

function categoryCondition(
	column: unknown,
	categories: NotificationInboxCategories | undefined,
	{ inArray, isNull, notInArray }: NotificationOperators,
): unknown {
	switch (categories?.operator) {
		case 'empty':
			return isNull(column)
		case 'in':
			return inArray(column, categories.values)
		case 'not_in':
			return notInArray(column, categories.values)
		default:
			return undefined
	}
}

function instantCondition(
	column: unknown,
	instants: NotificationInboxInstants | undefined,
	{ and, gt, gte, isNull, lt, lte }: NotificationOperators,
): unknown {
	if (instants?.operator !== 'range') {
		return instants?.operator === 'empty' ? isNull(column) : undefined
	}

	const { greaterThan, greaterThanOrEqual, lessThan, lessThanOrEqual } =
		instants

	return and(
		greaterThan && gt(column, greaterThan),
		greaterThanOrEqual && gte(column, greaterThanOrEqual),
		lessThan && lt(column, lessThan),
		lessThanOrEqual && lte(column, lessThanOrEqual),
	)
}

/**
 * The search over the texts among the payload's values, at any depth, each
 * matched on its own by nestjs-database's `searchCondition`: keys and
 * numbers are never read, and a value that is a prefixed id is skipped. No
 * index serves it — it reads the payloads of the person's rows.
 */
function payloadCondition(
	column: unknown,
	search: NotificationInboxSearch | undefined,
	{ sql }: NotificationOperators,
): unknown {
	if (!search) {
		return undefined
	}

	const text = sql`(payload_text.value #>> '{}')`
	const matches = searchCondition(
		{
			text,
		} as never,
		{
			fields: [
				'text',
			],
			mode: search.mode,
			term: search.term,
		} as never,
	)

	return sql`exists (select 1 from jsonb_path_query(${column}, 'strict $.** ? (@.type() == "string")') as payload_text(value) where ${text} !~ ${PAYLOAD_ID_PATTERN} and ${matches})`
}

/**
 * The in-app inbox on the `notification` table (`notificationTables`),
 * through the repository of `@turystack/nestjs-database` — a call inside a
 * `@Transactional` operation runs on its transaction.
 *
 * - `record` is one `INSERT … ON CONFLICT (key) DO UPDATE` that writes
 *   nothing new: a redelivered fact answers the row already there, and
 *   `created` says whether this call made it (the id it chose came back).
 * - Every route's read and change names the person: another person's row
 *   is not found.
 * - The scope's `audience` keeps the rows of that app and those of every
 *   app (`audience` null); its `organization_id`, the rows of that
 *   organization and those of none.
 * - The filters are conditions added to the scope's: they only narrow it.
 */
@Injectable()
export class PostgresqlNotificationInboxStore
	implements NotificationInboxStore
{
	constructor(
		@InjectRepository(NOTIFICATION_TABLE)
		private readonly notificationRepository: NotificationRepository,
	) {}

	async record(input: NotificationInboxRecordInput): Promise<{
		created: boolean
		notification: NotificationInboxRecord
	}> {
		const notificationId = generateId(NOTIFICATION_ID_PREFIXES.notification)
		const row = await this.notificationRepository.upsert({
			data: {
				actor_user_id: input.actor_user_id,
				audience: input.audience,
				category: input.category,
				created_at: input.recorded_at,
				key: input.key,
				notification_id: notificationId,
				organization_id: input.organization_id,
				payload: input.payload,
				topic: input.topic,
				user_id: input.user_id,
				workspace_id: input.workspace_id,
			},
			// The key onto itself: the conflict changes nothing, and the row
			// already there comes back.
			set: {
				key: input.key,
			},
			target: [
				'key',
			],
		})
		const notification = recordOf(row)

		return {
			created: notification.notification_id === notificationId,
			notification,
		}
	}

	async list(
		input: NotificationInboxListInput,
	): Promise<NotificationInboxPage> {
		const limit = Math.max(1, Math.floor(input.limit))
		const page = Math.max(1, Math.floor(input.page))
		const where: NotificationWhere = (fields, operators) =>
			operators.and(
				this._scope(input)(fields, operators),
				this._filter(input)(fields, operators),
				input.include_dismissed && !input.archived_only
					? undefined
					: this._shelf(input)(fields, operators),
				input.unread_only ? operators.isNull(fields.read_at) : undefined,
			)
		const [rows, total] = await Promise.all([
			this.notificationRepository.findMany({
				limit,
				offset: (page - 1) * limit,
				orderBy: (fields, { desc }) => [
					desc(fields.created_at),
					desc(fields.notification_id),
				],
				where,
			}),
			this.notificationRepository.count({
				where,
			}),
		])

		return {
			items: rows.map(recordOf),
			total,
		}
	}

	async counts(
		input: NotificationInboxCountsInput,
	): Promise<NotificationInboxCounts> {
		const visible: NotificationWhere = (fields, operators) =>
			operators.and(
				this._scope(input)(fields, operators),
				this._filter(input)(fields, operators),
				this._shelf(input)(fields, operators),
			)
		const [total, unread] = await Promise.all([
			this.notificationRepository.count({
				where: visible,
			}),
			this.notificationRepository.count({
				where: (fields, operators) =>
					operators.and(
						visible(fields, operators),
						operators.isNull(fields.read_at),
					),
			}),
		])

		return {
			total,
			unread,
		}
	}

	/**
	 * One `GROUP BY` over the organizations and the rows of none, whose group
	 * is added to each — they are in the scope of every organization.
	 */
	async countsMany(
		input: NotificationInboxCountsManyInput,
	): Promise<NotificationInboxOrganizationCounts[]> {
		const organizationIds = [
			...new Set(input.organization_ids),
		]

		if (organizationIds.length === 0) {
			return []
		}

		const { table } = this.notificationRepository
		const groups = await this.notificationRepository
			.query((columns) => ({
				organization_id: columns.organization_id,
				total: count(),
				unread: sql`count(*) filter (where ${columns.read_at} is null)`.mapWith(
					Number,
				),
			}))
			.where(
				and(
					this._scope(input)(table, OPERATORS) as SQL,
					this._filter(input)(table, OPERATORS) as SQL,
					this._shelf(input)(table, OPERATORS) as SQL,
					OPERATORS.or(
						OPERATORS.isNull(table.organization_id),
						OPERATORS.inArray(table.organization_id, organizationIds),
					) as SQL,
				),
			)
			.groupBy(table.organization_id)
		const byOrganization = new Map(
			groups.map((group) => [
				textOf(group.organization_id),
				group,
			]),
		)
		const countsOf = (organizationId: string | null) => {
			const group = byOrganization.get(organizationId)

			return {
				total: Number(group?.total ?? 0),
				unread: Number(group?.unread ?? 0),
			}
		}
		const shared = countsOf(null)

		return organizationIds.map((organization_id) => {
			const own = countsOf(organization_id)

			return {
				organization_id,
				total: own.total + shared.total,
				unread: own.unread + shared.unread,
			}
		})
	}

	async markRead(
		input: NotificationInboxTarget,
	): Promise<NotificationInboxRecord | undefined> {
		return this._change(input, 'read_at', input.at, true)
	}

	async markUnread(
		input: NotificationInboxTarget,
	): Promise<NotificationInboxRecord | undefined> {
		return this._change(input, 'read_at', null, false)
	}

	async dismiss(
		input: NotificationInboxTarget,
	): Promise<NotificationInboxRecord | undefined> {
		return this._change(input, 'dismissed_at', input.at, true)
	}

	async unarchive(
		input: NotificationInboxTarget,
	): Promise<NotificationInboxRecord | undefined> {
		return this._change(input, 'dismissed_at', null, false)
	}

	async markAllRead(
		input: NotificationInboxScope & {
			at: Date
		},
	): Promise<NotificationInboxCounts> {
		await this.notificationRepository.updateMany({
			data: {
				read_at: input.at,
			},
			where: (fields, operators) =>
				operators.and(
					this._scope(input)(fields, operators),
					operators.isNull(fields.read_at),
				),
		})

		return this.counts(input)
	}

	/**
	 * The person's rows of the audience and of every app, of the
	 * organization and of none, of the scope's topics.
	 */
	private _scope(scope: NotificationInboxScope): NotificationWhere {
		return (fields, operators) =>
			operators.and(
				operators.eq(fields.user_id, scope.user_id),
				scope.topics === undefined
					? undefined
					: operators.inArray(fields.topic, scope.topics),
				nullOr(fields.audience, scope.audience, operators),
				nullOr(fields.organization_id, scope.organization_id, operators),
			)
	}

	/** The rows of the categories, of the instants and with the text. */
	private _filter(filter: NotificationInboxFilter): NotificationWhere {
		return (fields, operators) =>
			operators.and(
				categoryCondition(fields.category, filter.category, operators),
				instantCondition(fields.created_at, filter.created_at, operators),
				payloadCondition(fields.payload, filter.search, operators),
			)
	}

	/** The dismissed rows with `archived_only`, else those not dismissed. */
	private _shelf(filter: NotificationInboxFilter): NotificationWhere {
		return (fields, { isNotNull, isNull }) =>
			filter.archived_only
				? isNotNull(fields.dismissed_at)
				: isNull(fields.dismissed_at)
	}

	/**
	 * Sets one column of the person's row, then reads it. `onlyWhenNull`
	 * keeps the first instant: read twice, a row keeps when it was read.
	 */
	private async _change(
		input: NotificationInboxTarget,
		column: 'dismissed_at' | 'read_at',
		value: Date | null,
		onlyWhenNull: boolean,
	): Promise<NotificationInboxRecord | undefined> {
		const own: NotificationWhere = (fields, operators) =>
			operators.and(
				operators.eq(fields.notification_id, input.notification_id),
				this._scope(input)(fields, operators),
			)

		await this.notificationRepository.updateMany({
			data: {
				[column]: value,
			},
			where: (fields, operators) =>
				operators.and(
					own(fields, operators),
					onlyWhenNull ? operators.isNull(fields[column]) : undefined,
				),
		})

		const row = await this.notificationRepository.findFirst({
			where: own,
		})

		return row ? recordOf(row) : undefined
	}
}
