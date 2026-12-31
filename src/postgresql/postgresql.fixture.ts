import type {
	NotificationOperators,
	NotificationRepository,
	NotificationRow,
	NotificationWhere,
} from '@/postgresql/postgresql.repository.js'

type Predicate = (row: NotificationRow) => boolean

/** Drizzle's operators as predicates over plain rows: what a `where` means. */
const operators: NotificationOperators = {
	and:
		(...conditions) =>
		(row: NotificationRow) =>
			conditions
				.filter((condition) => condition !== undefined)
				.every((condition) => (condition as Predicate)(row)),
	desc: (column) => ({
		desc: column,
	}),
	eq: (column, value) => (row: NotificationRow) =>
		row[column as string] === value,
	gt: (column, value) => (row: NotificationRow) =>
		(row[column as string] as number) > (value as number),
	gte: (column, value) => (row: NotificationRow) =>
		(row[column as string] as number) >= (value as number),
	inArray: (column, values) => (row: NotificationRow) =>
		values.includes(row[column as string]),
	isNotNull: (column) => (row: NotificationRow) =>
		row[column as string] !== null && row[column as string] !== undefined,
	isNull: (column) => (row: NotificationRow) =>
		row[column as string] === null || row[column as string] === undefined,
	lt: (column, value) => (row: NotificationRow) =>
		(row[column as string] as number) < (value as number),
	lte: (column, value) => (row: NotificationRow) =>
		(row[column as string] as number) <= (value as number),
	notInArray: (column, values) => (row: NotificationRow) =>
		!values.includes(row[column as string]),
	or:
		(...conditions) =>
		(row: NotificationRow) =>
			conditions.some((condition) => (condition as Predicate)(row)),
	sql: () => {
		throw new Error('raw SQL runs only on a real server')
	},
}

/** Each column's name stands for the column. */
const fields = new Proxy(
	{},
	{
		get: (_target, key) => key,
	},
) as Record<string, unknown>

/**
 * A repository over an array, honouring what the stores rely on: an
 * upsert's conflict keeps the row and applies `set`, `updateMany` answers
 * the rows it changed, `findMany` sorts, skips and limits. Ids are made for
 * the key column when a row leaves it out; `updated_at` is stamped.
 */
export function memoryRepository(options: {
	defaults?: () => NotificationRow
	key: string
}) {
	const rows: NotificationRow[] = []
	let made = 0
	const matching = (where: NotificationWhere) => {
		const predicate = where(fields, operators) as Predicate

		return rows.filter((row) => predicate(row))
	}
	const insert = (data: NotificationRow): NotificationRow => {
		made += 1

		const row = {
			created_at: new Date('2026-01-01T00:00:00.000Z'),
			[options.key]: `${options.key}-${made}`,
			updated_at: new Date('2026-01-01T00:00:00.000Z'),
			...options.defaults?.(),
			...data,
		}

		rows.push(row)

		return row
	}
	const upsertOne = (
		data: NotificationRow,
		target: string[],
		set: NotificationRow | undefined,
	): NotificationRow => {
		const existing = rows.find((row) =>
			target.every((column) => row[column] === data[column]),
		)

		if (!existing) {
			return insert(data)
		}

		const changes =
			set ??
			Object.fromEntries(
				Object.entries(data).filter(
					([column]) => column !== options.key && !target.includes(column),
				),
			)

		Object.assign(existing, changes)

		return existing
	}

	const repository: NotificationRepository = {
		count: async ({ where }) => matching(where).length,
		findFirst: async ({ where }) => {
			const [row] = matching(where)

			return row
				? {
						...row,
					}
				: undefined
		},
		findMany: async ({ limit, offset = 0, orderBy, where }) => {
			const found = [
				...matching(where),
			]
			const order = (orderBy?.(fields, operators) ?? []) as {
				desc: string
			}[]

			found.sort((left, right) => {
				for (const { desc: column } of order) {
					const a = left[column] as number | string | Date
					const b = right[column] as number | string | Date

					if (a < b) {
						return 1
					}

					if (a > b) {
						return -1
					}
				}

				return 0
			})

			return found
				.slice(offset, limit === undefined ? undefined : offset + limit)
				.map((row) => ({
					...row,
				}))
		},
		query: () => {
			throw new Error('a grouped select runs only on a real server')
		},
		table: fields,
		updateMany: async ({ data, where }) => {
			const changed = matching(where)

			for (const row of changed) {
				Object.assign(row, data, {
					updated_at: new Date('2026-01-02T00:00:00.000Z'),
				})
			}

			return changed.map((row) => ({
				...row,
			}))
		},
		upsert: async ({ data, set, target }) => ({
			...upsertOne(data, target, set),
		}),
		upsertMany: async ({ data, target }) =>
			data.map((row) => ({
				...upsertOne(row, target, undefined),
			})),
	}

	return {
		repository,
		rows,
	}
}
