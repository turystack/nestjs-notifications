import type { z } from 'zod'

import {
	assertDefinitionId,
	recordAlertArchitecture,
} from '@/architecture.registry.js'
import {
	NOTIFICATION_ALERT_LEVELS,
	type NotificationAlertLevel,
} from '@/notifications.constants.js'

/**
 * Who the alerts are computed for, as a source's `query` receives it: the
 * session's person, and the organization and workspace it acts in. With an
 * `organization_id` (a console, a management app) the alerts are usually
 * the organization's; without one (a member), the person's own.
 */
export type NotificationAlertScope = {
	/**
	 * The app asking: only its alerts are answered. An alert served to
	 * several apps runs one statement for each — filter by it when an app
	 * sees fewer rows than another.
	 */
	audience: string
	/** The organization the session acts in; `null` for none. */
	organization_id: string | null
	/** The person asking. */
	user_id: string
	/** The workspace the session acts in; `null` for none. */
	workspace_id: string | null
}

/**
 * One open item of an alert, as `action.to` reads it: the record it is
 * about, since when it is open (`null` when unknown) and its variables, as
 * the alert's schema parsed them.
 */
export type NotificationAlertOpenItem<Variables> = {
	since: Date | null
	subject_id: string
	variables: Variables
}

/** What the app opens to resolve an item: a kind and where. */
export type NotificationAlertAction<Variables> = {
	/** What the app does — `'open'`, `'pay'`: the app's own vocabulary. */
	kind: string
	/** Where, from the item: `(alert) => \`/billing/invoices/${alert.subject_id}\``. */
	to: (alert: NotificationAlertOpenItem<Variables>) => string
}

/** The schema of an alert's variables: an object, like a topic's payload. */
export type NotificationAlertVariablesSchema = z.ZodType<
	Record<string, unknown>
>

/**
 * The apps that show an alert: one (`audience: 'console'`) or several
 * (`audiences: ['console', 'management']`) — the same id answered to each.
 */
export type NotificationAlertAudiences =
	| {
			/** The app that shows it (`'console'`, `'management'`, `'member'`). */
			audience: string
			audiences?: never
	  }
	| {
			audience?: never
			/** The apps that show it, each answered the same id: `['console', 'management']`. */
			audiences: readonly string[]
	  }

/** What {@link defineNotificationAlert} takes. */
export type NotificationAlertDefinition<
	Id extends string,
	Schema extends NotificationAlertVariablesSchema,
> = NotificationAlertAudiences & {
	/** What the app opens to resolve it. Unset, the item names no action. */
	action?: NotificationAlertAction<z.output<Schema>>
	/** Groups alerts, like a topic's category: `'billing'`. */
	category: string
	/**
	 * `domain.name`, lowercase: `'billing.invoice_past_due'` — the `alert_id`
	 * its source's rows carry. Unique per app: another definition may reuse
	 * it for other apps.
	 */
	id: Id
	/**
	 * `'critical'` · `'warning'` · `'info'`: the order the list answers in.
	 * The level of a row without a `level` column (or with it null); a row's
	 * own `level` wins, so one kind escalates as its condition worsens.
	 * Unset, every row must carry its level.
	 */
	level?: NotificationAlertLevel
	/**
	 * The `subject:action` key a person must hold to see it, checked per
	 * person after the source ran. Unset: whoever reads the audience's
	 * alerts sees it.
	 */
	permission?: string
	/** The values each item carries (zod), parsed from the row's `variables` on every read. */
	variables: Schema
}

/** A declared alert kind: what a source lists. */
export type NotificationAlert<
	Id extends string = string,
	Schema extends
		NotificationAlertVariablesSchema = NotificationAlertVariablesSchema,
> = Readonly<{
	action: NotificationAlertAction<z.output<Schema>> | null
	/** The apps that show it, at least one. */
	audiences: readonly string[]
	category: string
	id: Id
	kind: 'notification_alert'
	/** The level of a row that carries none; `null`: every row carries its own. */
	level: NotificationAlertLevel | null
	permission: string | null
	variables: Schema
}>

/** An alert of any id and variables — what the registry holds. */
// biome-ignore lint/suspicious/noExplicitAny: a registry holds every variables type
export type AnyNotificationAlert = NotificationAlert<string, any>

/**
 * A statement built with drizzle's `sql` tagged template (`SQL`): the
 * scope's values interpolated into it are bound parameters, never text.
 * Typed by its shape so the root entry needs no drizzle-orm.
 */
export type NotificationAlertQuery = {
	getSQL(): unknown
}

/** What {@link defineNotificationAlertSource} takes. */
export type NotificationAlertSourceDefinition<
	Alerts extends readonly AnyNotificationAlert[],
> = {
	/**
	 * The alert kinds its rows answer — each in this source only. Two
	 * definitions may share an id when they serve different apps (the team's
	 * and the person's, with different variables): a row is read against the
	 * definition of the app asking.
	 */
	alerts: Alerts
	/** Names it in errors. Default: its alerts' ids joined by `+`. */
	id?: string
	/**
	 * The domain's one statement for every alert of the source, built with
	 * drizzle's `sql` from the scope. Each row has the columns `alert_id`
	 * (text: the id of one of `alerts`), `subject_id` (text), `since`
	 * (timestamptz or null) and `variables` (jsonb), and optionally `level`
	 * (text: `'critical'`, `'warning'` or `'info'`; null takes the alert's
	 * default). The alert kinds are usually `union all`ed; joins with other
	 * domains' tables are fine. `scope.audience` says which app asks, for an
	 * alert served to several.
	 */
	query: (scope: NotificationAlertScope) => NotificationAlertQuery
}

/** A declared source: what `forRoot({ alertSources })` registers. */
export type NotificationAlertSource<
	Alerts extends
		readonly AnyNotificationAlert[] = readonly AnyNotificationAlert[],
> = Readonly<{
	alerts: Alerts
	id: string
	kind: 'notification_alert_source'
	query: (scope: NotificationAlertScope) => NotificationAlertQuery
}>

const CATEGORY_PATTERN = /^[a-z][a-z0-9_-]*$/
const AUDIENCE_PATTERN = /^[a-z][a-z0-9-]*$/
const PERMISSION_PATTERN = /^[^\s:]+:[^\s:]+$/

/**
 * The apps of a definition — `audience` or `audiences`, exactly one —
 * frozen, each lowercase and listed once.
 */
function audiencesOf(
	definer: string,
	id: string,
	definition: {
		audience?: unknown
		audiences?: unknown
	},
): readonly string[] {
	if (definition.audience !== undefined && definition.audiences !== undefined) {
		throw new Error(
			`[${definer}] '${id}' takes audience or audiences, not both`,
		)
	}

	const listed =
		definition.audiences !== undefined
			? definition.audiences
			: [
					definition.audience,
				]

	if (!Array.isArray(listed) || listed.length === 0) {
		throw new Error(`[${definer}] '${id}' audiences must list at least one app`)
	}

	const seen = new Set<string>()

	for (const audience of listed) {
		if (typeof audience !== 'string' || !AUDIENCE_PATTERN.test(audience)) {
			throw new Error(
				`[${definer}] '${id}' audience '${String(audience)}' must be lowercase — e.g. 'console'`,
			)
		}

		if (seen.has(audience)) {
			throw new Error(
				`[${definer}] '${id}' lists the audience '${audience}' twice`,
			)
		}

		seen.add(audience)
	}

	return Object.freeze([
		...seen,
	])
}

/** Whether a value is an alert `defineNotificationAlert` declared. */
export function isNotificationAlert(
	value: unknown,
): value is AnyNotificationAlert {
	return (
		(
			value as
				| {
						kind?: unknown
				  }
				| undefined
		)?.kind === 'notification_alert'
	)
}

/** Whether a value is a source `defineNotificationAlertSource` declared. */
export function isNotificationAlertSource(
	value: unknown,
): value is NotificationAlertSource {
	return (
		(
			value as
				| {
						kind?: unknown
				  }
				| undefined
		)?.kind === 'notification_alert_source'
	)
}

/**
 * Declares one alert kind: something that can be open for someone to do
 * right now — an invoice past due, a document about to expire. It holds no
 * query: the domain's {@link defineNotificationAlertSource} computes its
 * items, with the domain's other alerts, in one statement each time the
 * alerts are read. Nothing is stored: what is no longer open is simply no
 * longer answered.
 *
 * @example
 * ```ts
 * export const invoicePastDueAlert = defineNotificationAlert({
 *   id: 'billing.invoice_past_due',
 *   category: 'billing',
 *   audiences: ['console', 'management'],
 *   level: 'warning', // a row's `level` column wins: 'critical' once overdue
 *   permission: 'console:invoice.read',
 *   variables: z.object({ invoice_number: z.string(), amount: z.number() }),
 *   action: { kind: 'open', to: (alert) => `/billing/invoices/${alert.subject_id}` },
 * })
 * ```
 *
 * @throws {Error} on an id that is not `domain.name`, a category or
 * audience that is not lowercase, both `audience` and `audiences`, no
 * audience, an audience listed twice, an unknown level, a permission that is no
 * `subject:action` key, variables that are no zod schema, or an action
 * without `kind` and `to`.
 */
export function defineNotificationAlert<
	const Id extends string,
	Schema extends NotificationAlertVariablesSchema,
>(
	definition: NotificationAlertDefinition<Id, Schema>,
): NotificationAlert<Id, Schema> {
	const definer = 'defineNotificationAlert'

	assertDefinitionId(definer, definition.id)

	const { id } = definition

	if (
		typeof definition.category !== 'string' ||
		!CATEGORY_PATTERN.test(definition.category)
	) {
		throw new Error(
			`[${definer}] '${id}' category '${String(definition.category)}' must be lowercase — e.g. 'billing'`,
		)
	}

	const audiences = audiencesOf(definer, id, definition)

	if (
		definition.level !== undefined &&
		!(NOTIFICATION_ALERT_LEVELS as readonly string[]).includes(definition.level)
	) {
		throw new Error(
			`[${definer}] '${id}' level '${String(definition.level)}' must be critical, warning or info`,
		)
	}

	if (
		definition.permission !== undefined &&
		(typeof definition.permission !== 'string' ||
			!PERMISSION_PATTERN.test(definition.permission))
	) {
		throw new Error(
			`[${definer}] '${id}' permission must be a \`subject:action\` key`,
		)
	}

	const hasSchema =
		typeof (
			definition.variables as
				| {
						safeParse?: unknown
				  }
				| undefined
		)?.safeParse === 'function'

	if (!hasSchema) {
		throw new Error(`[${definer}] '${id}' variables must be a zod schema`)
	}

	const { action } = definition
	const validAction =
		action === undefined ||
		(typeof action?.kind === 'string' &&
			action.kind.trim() !== '' &&
			typeof action.to === 'function')

	if (!validAction) {
		throw new Error(`[${definer}] '${id}' action must be { kind, to(alert) }`)
	}

	const alert: NotificationAlert<Id, Schema> = Object.freeze({
		action: action ?? null,
		audiences,
		category: definition.category,
		id,
		kind: 'notification_alert',
		level: definition.level ?? null,
		permission: definition.permission ?? null,
		variables: definition.variables,
	})

	recordAlertArchitecture({
		audiences: [
			...audiences,
		],
		category: alert.category,
		id: alert.id,
		level: alert.level,
	})

	return alert
}

/**
 * Declares a domain's one statement for its alerts: `query(scope)` builds,
 * with drizzle's `sql`, a single SQL statement whose rows are the open items
 * of every alert it lists — `alert_id`, `subject_id`, `since`, `variables`
 * and, when the level depends on the row, `level`.
 * Register it in `NotificationsModule.forRoot({ alertSources })`.
 * PostgreSQL only: `NotificationsPostgresqlModule` runs it on the project's
 * connection.
 *
 * @example
 * ```ts
 * export const billingAlertSource = defineNotificationAlertSource({
 *   alerts: [invoicePastDueAlert, paymentMethodExpiringAlert],
 *   query: (scope) => sql`
 *     select 'billing.invoice_past_due' as alert_id, invoice_id as subject_id,
 *            due_at as since,
 *            case when due_at < now() - interval '7 days' then 'critical' end as level,
 *            jsonb_build_object('invoice_number', number, 'amount', amount_due) as variables
 *       from invoice
 *      where organization_id = ${scope.organization_id} and status = 'past_due'
 *     union all
 *     select 'billing.payment_method_expiring', payment_method_id, null, null,
 *            jsonb_build_object('last4', last4)
 *       from payment_method
 *      where organization_id = ${scope.organization_id} and expires_at < now() + interval '30 days'
 *   `,
 * })
 * ```
 *
 * @throws {Error} on no alerts, an entry that is no alert, an alert listed
 * twice, two alerts serving one id to the same app, or a `query` that is
 * no function.
 */
export function defineNotificationAlertSource<
	const Alerts extends readonly AnyNotificationAlert[],
>(
	definition: NotificationAlertSourceDefinition<Alerts>,
): NotificationAlertSource<Alerts> {
	const definer = 'defineNotificationAlertSource'
	const alerts = Array.isArray(definition.alerts) ? definition.alerts : []
	const id =
		definition.id ??
		alerts
			.map((alert) =>
				String(
					(
						alert as
							| {
									id?: unknown
							  }
							| undefined
					)?.id,
				),
			)
			.join('+')

	if (alerts.length === 0) {
		throw new Error(`[${definer}] '${id}' lists no alert`)
	}

	const listed = new Set<AnyNotificationAlert>()
	const served = new Set<string>()

	for (const alert of alerts) {
		if (!isNotificationAlert(alert)) {
			throw new Error(
				`[${definer}] '${id}' lists an entry not declared with defineNotificationAlert`,
			)
		}

		if (listed.has(alert)) {
			throw new Error(`[${definer}] '${id}' lists '${alert.id}' twice`)
		}

		listed.add(alert)

		// One id per app: the team's and the person's definitions of one id are fine.
		for (const audience of alert.audiences) {
			const key = `${audience} ${alert.id}`

			if (served.has(key)) {
				throw new Error(
					`[${definer}] '${id}' serves '${alert.id}' to '${audience}' twice — an id is unique per audience`,
				)
			}

			served.add(key)
		}
	}

	if (typeof id !== 'string' || id.trim() === '') {
		throw new Error(`[${definer}] id must be a non-blank string`)
	}

	if (typeof definition.query !== 'function') {
		throw new Error(`[${definer}] '${id}' query must be (scope) => sql\`…\``)
	}

	return Object.freeze({
		alerts,
		id,
		kind: 'notification_alert_source',
		query: definition.query,
	}) as NotificationAlertSource<Alerts>
}
