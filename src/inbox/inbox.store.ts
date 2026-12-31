/**
 * One row of a person's in-app inbox: the fact as it was when sent — the
 * topic and its payload, never reread from the domain.
 */
export type NotificationInboxRecord = {
	/** The person whose action caused it; `null` for none. */
	actor_user_id: string | null
	/** The app that shows it; `null` when every app does. */
	audience: string | null
	category: string
	created_at: Date
	/** When the person dismissed it; the row stays. */
	dismissed_at: Date | null
	/**
	 * `<topic>:<user_id>:<identifier>`: the fact's key, unique — the same
	 * fact recorded twice is one row.
	 */
	key: string
	notification_id: string
	/** The organization it belongs to; `null` for none (the person's own). */
	organization_id: string | null
	payload: Readonly<Record<string, unknown>>
	read_at: Date | null
	topic: string
	user_id: string
	/** The workspace (location) it belongs to; `null` for none. */
	workspace_id: string | null
}

/** What the worker records: the row without its id, dates and state. */
export type NotificationInboxRecordInput = {
	actor_user_id: string | null
	audience: string | null
	category: string
	key: string
	organization_id: string | null
	payload: Readonly<Record<string, unknown>>
	/** The instant the worker recorded it. */
	recorded_at: Date
	topic: string
	user_id: string
	workspace_id: string | null
}

/** One person's inbox, as a route reads it. */
export type NotificationInboxScope = {
	/** Only this app's rows and those of every app; unset, every row. */
	audience?: string | null
	/**
	 * Only this organization's rows and those of no organization (the
	 * person's own: a sign-in, a password change); `null`, only the latter;
	 * unset, every row.
	 */
	organization_id?: string | null
	/** Only the rows of these topics; unset, any. */
	topics?: readonly string[]
	user_id: string
}

/** The categories a read keeps: query-dsl's `List`, as `ListSchema` parses it. */
export type NotificationInboxCategories =
	| {
			operator: 'empty' | 'present'
	  }
	| {
			operator: 'in' | 'not_in'
			values: readonly string[]
	  }

/**
 * The instants a read keeps: what query-dsl's `resolveDateRange` answers for
 * a `DateRange` — the caller resolves it, since it knows the time zone.
 */
export type NotificationInboxInstants =
	| {
			operator: 'empty' | 'present'
	  }
	| {
			greaterThan?: Date
			greaterThanOrEqual?: Date
			lessThan?: Date
			lessThanOrEqual?: Date
			operator: 'range'
	  }

/** The text a read looks for: query-dsl's `Search`, as `SearchSchema` parses it. */
export type NotificationInboxSearch = {
	mode: 'contains' | 'exact' | 'starts_with'
	/** Literal: `%` and `_` are characters like any other. */
	term: string
}

/** What narrows a read inside its scope; the filters add up. */
export type NotificationInboxFilter = {
	/** Only the dismissed rows; unset, only those not dismissed. */
	archived_only?: boolean
	/** Only the rows recorded under these categories; unset, any. */
	category?: NotificationInboxCategories
	/** Only the rows sent within these instants; unset, any. */
	created_at?: NotificationInboxInstants
	/**
	 * Only the rows whose payload holds the text in one of its values, at any
	 * depth, whatever the case and the accents. Keys, numbers and prefixed ids
	 * (`usr_…`) are not searched.
	 */
	search?: NotificationInboxSearch
}

/** What the badge counts: the scope, narrowed by the filters. */
export type NotificationInboxCountsInput = NotificationInboxScope &
	NotificationInboxFilter

/** A page of the inbox: newest first. */
export type NotificationInboxListInput = NotificationInboxCountsInput & {
	/** Dismissed rows are left out unless asked for; `archived_only` wins. */
	include_dismissed?: boolean
	/** Rows per page, at least 1. */
	limit: number
	/** 1-based. */
	page: number
	/** Only the unread rows. */
	unread_only?: boolean
}

/** A page and the count of every row that matched. */
export type NotificationInboxPage = {
	items: readonly NotificationInboxRecord[]
	total: number
}

/**
 * The badge of an inbox: rows not dismissed (with `archived_only`, the
 * dismissed ones), and those of them not read.
 */
export type NotificationInboxCounts = {
	total: number
	unread: number
}

/**
 * The badges of several organizations at once: what `counts` takes, with the
 * organizations in the place of the one.
 */
export type NotificationInboxCountsManyInput = Omit<
	NotificationInboxCountsInput,
	'organization_id'
> & {
	organization_ids: readonly string[]
}

/** The badge of one organization, as `counts` answers it. */
export type NotificationInboxOrganizationCounts = NotificationInboxCounts & {
	organization_id: string
}

/** One row of a person's inbox, as a route acts on it. */
export type NotificationInboxTarget = {
	/** The instant of the change. */
	at: Date
	/**
	 * Only a row of this app or of every app; unset, any. A row of another
	 * app is not found — and not changed.
	 */
	audience?: string | null
	notification_id: string
	/**
	 * Only a row of this organization or of none; unset, any. A row of
	 * another organization is not found — and not changed.
	 */
	organization_id?: string | null
	/** Only a row of one of these topics; unset, any. */
	topics?: readonly string[]
	user_id: string
}

/**
 * Where the in-app inbox lives. The worker only `record`s; the routes
 * (`/contract`) read and change one person's rows. Implemented in memory
 * here and by the `/postgresql` tables; provided under
 * `NOTIFICATION_INBOX_STORE`.
 */
export interface NotificationInboxStore {
	/**
	 * Records a row once per `key`: a repeat returns the row already there
	 * with `created: false` — a redelivered notification is not a new one.
	 */
	record(input: NotificationInboxRecordInput): Promise<{
		created: boolean
		notification: NotificationInboxRecord
	}>
	/** A page of the person's rows, newest first. */
	list(input: NotificationInboxListInput): Promise<NotificationInboxPage>
	/** The person's badge. */
	counts(input: NotificationInboxCountsInput): Promise<NotificationInboxCounts>
	/**
	 * The person's badge in each organization, in one read: what `counts`
	 * answers for each, in the order asked for, an id asked twice once. One
	 * with no row counts zero. The rows of no organization count in every
	 * one, so the badges do not add up to a total.
	 */
	countsMany(
		input: NotificationInboxCountsManyInput,
	): Promise<NotificationInboxOrganizationCounts[]>
	/** Marks one row read; `undefined` when the person has no such row. */
	markRead(
		input: NotificationInboxTarget,
	): Promise<NotificationInboxRecord | undefined>
	/** Marks one row unread; `undefined` when the person has no such row. */
	markUnread(
		input: NotificationInboxTarget,
	): Promise<NotificationInboxRecord | undefined>
	/** Dismisses one row (it stays); `undefined` when the person has no such row. */
	dismiss(
		input: NotificationInboxTarget,
	): Promise<NotificationInboxRecord | undefined>
	/** Brings one dismissed row back; `undefined` when the person has no such row. */
	unarchive(
		input: NotificationInboxTarget,
	): Promise<NotificationInboxRecord | undefined>
	/** Marks every unread row of the scope read; returns the badge after. */
	markAllRead(
		input: NotificationInboxScope & {
			at: Date
		},
	): Promise<NotificationInboxCounts>
}
