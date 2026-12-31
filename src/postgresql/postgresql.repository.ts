/**
 * The repository of one of the notification tables, as far as the stores
 * use it. The lib cannot name `Repository<'notification'>`: that type comes
 * from the project's schema. The `where` and `orderBy` callbacks receive
 * the table's columns and Drizzle's operators.
 */
export type NotificationOperators = {
	and(...conditions: unknown[]): unknown
	desc(column: unknown): unknown
	eq(column: unknown, value: unknown): unknown
	gt(column: unknown, value: unknown): unknown
	gte(column: unknown, value: unknown): unknown
	inArray(column: unknown, values: readonly unknown[]): unknown
	isNotNull(column: unknown): unknown
	isNull(column: unknown): unknown
	lt(column: unknown, value: unknown): unknown
	lte(column: unknown, value: unknown): unknown
	notInArray(column: unknown, values: readonly unknown[]): unknown
	or(...conditions: unknown[]): unknown
	sql(strings: TemplateStringsArray, ...values: unknown[]): unknown
}

export type NotificationWhere = (
	fields: Record<string, unknown>,
	operators: NotificationOperators,
) => unknown

export type NotificationRow = Record<string, unknown>

export type NotificationRepository = {
	/** The table, its columns by name. */
	readonly table: Record<string, unknown>
	count(options: { where: NotificationWhere }): Promise<number>
	findFirst(options: { where: NotificationWhere }): Promise<unknown>
	findMany(options: {
		limit?: number
		offset?: number
		orderBy?: (
			fields: Record<string, unknown>,
			operators: NotificationOperators,
		) => unknown[]
		where: NotificationWhere
	}): Promise<unknown[]>
	/** A select on the table, the test rows left out as in every read. */
	query(fields: (columns: Record<string, unknown>) => NotificationRow): {
		where(condition: unknown): {
			groupBy(column: unknown): Promise<NotificationRow[]>
		}
	}
	updateMany(options: {
		data: NotificationRow
		where: NotificationWhere
	}): Promise<unknown[]>
	upsert(options: {
		data: NotificationRow
		set?: NotificationRow
		target: string[]
	}): Promise<unknown>
	upsertMany(options: {
		data: NotificationRow[]
		target: string[]
	}): Promise<unknown[]>
}

/** A timestamp column as a `Date` — a driver may hand back text. */
export function instantOf(value: unknown): Date {
	return value instanceof Date ? value : new Date(String(value))
}

/** A nullable timestamp column. */
export function optionalInstantOf(value: unknown): Date | null {
	return value === null || value === undefined ? null : instantOf(value)
}

/** A nullable text column. */
export function textOf(value: unknown): string | null {
	return value === null || value === undefined ? null : String(value)
}
