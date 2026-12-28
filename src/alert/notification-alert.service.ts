import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common'

import {
	NOTIFICATION_ALERT_LEVELS,
	NOTIFICATIONS_RUNTIME,
	type NotificationAlertLevel,
} from '@/notifications.constants.js'
import { NotificationAlertInvalidError } from '@/notifications.errors.js'
import type { NotificationsRuntime } from '@/notifications.runtime.js'

import type {
	AnyNotificationAlert,
	NotificationAlertScope,
	NotificationAlertSource,
} from '@/alert/alert.define.js'
import type {
	NotificationAlertQueryRunner,
	NotificationAlertRow,
} from '@/alert/alert.query-runner.js'

/** What {@link NotificationAlertService.list} takes. */
export type NotificationAlertListInput = {
	/** The app asking: only its alerts are answered. */
	audience: string
	/**
	 * Whether the person holds a permission — the route's
	 * `AccessService.canPerformAction`. An alert whose `permission` it
	 * refuses is left out. Unset, every alert of the audience is answered.
	 */
	can?: (permission: string) => boolean
	/** The organization the session acts in; `null` for none (the person's own alerts). */
	organization_id: string | null
	user_id: string
	/** The workspace the session acts in; unset or `null` for none. */
	workspace_id?: string | null
}

/** One open item, as the list answers it. */
export type NotificationAlertItem = {
	action: {
		kind: string
		to: string
	} | null
	/** `<id>:<subject_id>`: stable while the item stays open. */
	alert_id: string
	category: string
	/** The alert kind. */
	id: string
	level: NotificationAlertLevel
	since: Date | null
	variables: Record<string, unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A `timestamptz` as the driver hands it: a `Date`, or its text. */
function sinceOf(value: unknown): Date | null | undefined {
	if (value === null || value === undefined) {
		return null
	}

	const instant =
		value instanceof Date
			? value
			: typeof value === 'string'
				? new Date(value)
				: undefined

	return instant && !Number.isNaN(instant.getTime()) ? instant : undefined
}

/** A `jsonb` as the driver hands it: an object, or its text. */
function variablesOf(value: unknown): unknown {
	if (typeof value !== 'string') {
		return value
	}

	try {
		return JSON.parse(value)
	} catch {
		return undefined
	}
}

/**
 * A row's `level` as the driver hands it: absent or null takes the
 * alert's default; anything else must be one of the closed set.
 */
function levelOf(
	value: unknown,
	fallback: NotificationAlertLevel | null,
): NotificationAlertLevel | 'invalid' | 'missing' {
	if (value === null || value === undefined) {
		return fallback ?? 'missing'
	}

	return (NOTIFICATION_ALERT_LEVELS as readonly unknown[]).includes(value)
		? (value as NotificationAlertLevel)
		: 'invalid'
}

/** Most urgent first, then the oldest; an item without `since` after the dated ones. */
function compareItems(
	left: NotificationAlertItem,
	right: NotificationAlertItem,
): number {
	const byLevel =
		NOTIFICATION_ALERT_LEVELS.indexOf(left.level) -
		NOTIFICATION_ALERT_LEVELS.indexOf(right.level)

	if (byLevel !== 0) {
		return byLevel
	}

	const leftSince = left.since?.getTime() ?? Number.POSITIVE_INFINITY
	const rightSince = right.since?.getTime() ?? Number.POSITIVE_INFINITY

	if (leftSince !== rightSince) {
		return leftSince < rightSince ? -1 : 1
	}

	return left.alert_id.localeCompare(right.alert_id)
}

/**
 * The alerts: what is open for someone to do right now, **always
 * calculated** — nothing is stored, nothing is cached. `list` runs, with
 * one `Promise.all`, the statement of each source that has an alert the
 * reader may see — one statement per domain — on the project's database
 * (`NOTIFICATION_ALERT_QUERY_RUNNER`, PostgreSQL), then reads each row:
 * its `alert_id` names one of the source's alerts — the definition that
 * serves that id to the app asking, an id being unique per app — its `variables` pass
 * that alert's schema, its `level` (when the row has one) is critical,
 * warning or info — else the alert's default level. It answers the audience's alerts the person may
 * see, critical → warning → info, the oldest `since` first.
 *
 * Nothing is swallowed: a statement that fails fails the whole list with
 * its error; a row naming an alert the source does not list, or whose
 * columns or variables are not what the alert says, fails it with
 * `notifications.alert_invalid` (500).
 *
 * Global, next to `NotificationService`.
 */
@Injectable()
export class NotificationAlertService implements OnApplicationBootstrap {
	constructor(
		@Inject(NOTIFICATIONS_RUNTIME)
		private readonly _runtime: NotificationsRuntime,
	) {}

	/**
	 * An app with alert sources and nothing to run them fails the boot.
	 *
	 * @throws {Error} naming `NotificationsPostgresqlModule`.
	 */
	onApplicationBootstrap(): void {
		if (this._runtime.alerts.sources().length > 0) {
			this._runner()
		}
	}

	/** The open items of the audience's alerts for the scope, in order. */
	async list(
		input: NotificationAlertListInput,
	): Promise<NotificationAlertItem[]> {
		const scope: NotificationAlertScope = {
			audience: input.audience,
			organization_id: input.organization_id ?? null,
			user_id: input.user_id,
			workspace_id: input.workspace_id ?? null,
		}
		const visible = (alert: AnyNotificationAlert): boolean =>
			alert.audiences.includes(input.audience) &&
			(alert.permission === null ||
				input.can === undefined ||
				input.can(alert.permission))
		// A source none of whose alerts the reader may see is not run.
		const sources = this._runtime.alerts
			.sources()
			.filter((source) => source.alerts.some(visible))

		if (sources.length === 0) {
			return []
		}

		const runner = this._runner()
		const answers = await Promise.all(
			sources.map(async (source) => ({
				rows: await runner.execute(source.query(scope)),
				source,
			})),
		)
		const items: NotificationAlertItem[] = []
		const seen = new Set<string>()

		for (const { rows, source } of answers) {
			for (const row of rows) {
				const item = this._item(source, row, input.audience)

				// A row of an id the source serves only to other apps is not this app's.
				if (item === null) {
					continue
				}

				// The same subject twice is one item: its id stays unique.
				if (visible(item.alert) && !seen.has(item.value.alert_id)) {
					seen.add(item.value.alert_id)
					items.push(item.value)
				}
			}
		}

		return items.sort(compareItems)
	}

	/**
	 * One row, read against the alert that serves its `alert_id` to the
	 * app asking; `null` when the source serves that id to other apps only.
	 *
	 * @throws {NotificationAlertInvalidError} on an `alert_id` the source
	 * does not list, a blank `subject_id`, a `since` that is no instant, a
	 * `level` out of the closed set (or none for an alert without a default),
	 * variables the alert's schema refuses, or an action that fails.
	 */
	private _item(
		source: NotificationAlertSource,
		row: NotificationAlertRow,
		audience: string,
	): {
		alert: AnyNotificationAlert
		value: NotificationAlertItem
	} | null {
		if (!isRecord(row)) {
			throw new NotificationAlertInvalidError(source.id, 'invalid_row')
		}

		const named = source.alerts.filter(
			(candidate) => candidate.id === row.alert_id,
		)
		const alert = named.find((candidate) =>
			candidate.audiences.includes(audience),
		)

		if (!alert && named.length > 0) {
			return null
		}

		if (!alert) {
			throw new NotificationAlertInvalidError(
				`${source.id}:${String(row.alert_id)}`,
				'alert_unknown',
			)
		}

		const fail = (reason: string): never => {
			throw new NotificationAlertInvalidError(alert.id, reason)
		}
		const subjectId = row.subject_id
		const since = sinceOf(row.since)

		if (typeof subjectId !== 'string' || subjectId === '') {
			return fail('subject_invalid')
		}

		if (since === undefined) {
			return fail('since_invalid')
		}

		const level = levelOf(row.level, alert.level)

		if (level === 'invalid' || level === 'missing') {
			return fail(`level_${level}`)
		}

		const parsed = alert.variables.safeParse(variablesOf(row.variables))

		if (!parsed.success) {
			return fail('variables_invalid')
		}

		const variables = parsed.data as Record<string, unknown>
		let to: unknown

		try {
			to = alert.action?.to({
				since,
				subject_id: subjectId,
				variables,
			})
		} catch {
			return fail('action_failed')
		}

		if (alert.action && typeof to !== 'string') {
			return fail('action_failed')
		}

		return {
			alert,
			value: {
				action: alert.action
					? {
							kind: alert.action.kind,
							to: to as string,
						}
					: null,
				alert_id: `${alert.id}:${subjectId}`,
				category: alert.category,
				id: alert.id,
				level,
				since,
				variables,
			},
		}
	}

	private _runner(): NotificationAlertQueryRunner {
		const runner = this._runtime.alertQueryRunner()

		if (!runner) {
			throw new Error(
				'[NotificationsModule] alert sources are registered and nothing runs them — import NotificationsPostgresqlModule.register() (or provide NOTIFICATION_ALERT_QUERY_RUNNER)',
			)
		}

		return runner
	}
}
