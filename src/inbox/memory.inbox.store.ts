import { matchesFilter } from '@/inbox/inbox.filter.js'
import type {
	NotificationInboxCounts,
	NotificationInboxCountsInput,
	NotificationInboxCountsManyInput,
	NotificationInboxListInput,
	NotificationInboxOrganizationCounts,
	NotificationInboxPage,
	NotificationInboxRecord,
	NotificationInboxRecordInput,
	NotificationInboxScope,
	NotificationInboxStore,
	NotificationInboxTarget,
} from '@/inbox/inbox.store.js'

/** Whether a value is the scope's, or `null` (every app, no organization). */
function admits(value: string | null, scoped: string | null | undefined) {
	return scoped === undefined || value === null || value === scoped
}

/**
 * Whether a row belongs to the scope: the person's, of the audience or of
 * every app, of the organization or of none, of one of its topics.
 */
function inScope(
	record: NotificationInboxRecord,
	scope: NotificationInboxScope,
): boolean {
	return (
		record.user_id === scope.user_id &&
		(scope.topics === undefined || scope.topics.includes(record.topic)) &&
		admits(record.audience, scope.audience) &&
		admits(record.organization_id, scope.organization_id)
	)
}

/**
 * The in-app inbox in this process' memory: the default of an app without
 * the `/postgresql` tables, and the inbox `/testing` reads. Rows are ids
 * `notification-<n>`, newest first on a page.
 */
export class MemoryNotificationInboxStore implements NotificationInboxStore {
	/** Every row ever recorded, oldest first. */
	readonly records: NotificationInboxRecord[] = []
	private readonly _byKey = new Map<string, NotificationInboxRecord>()
	private _recorded = 0

	async record(input: NotificationInboxRecordInput): Promise<{
		created: boolean
		notification: NotificationInboxRecord
	}> {
		const existing = this._byKey.get(input.key)

		if (existing) {
			return {
				created: false,
				notification: {
					...existing,
				},
			}
		}

		this._recorded += 1

		const notification: NotificationInboxRecord = {
			actor_user_id: input.actor_user_id,
			audience: input.audience,
			category: input.category,
			created_at: input.recorded_at,
			dismissed_at: null,
			key: input.key,
			notification_id: `notification-${this._recorded}`,
			organization_id: input.organization_id,
			payload: input.payload,
			read_at: null,
			topic: input.topic,
			user_id: input.user_id,
			workspace_id: input.workspace_id,
		}

		this.records.push(notification)
		this._byKey.set(input.key, notification)

		return {
			created: true,
			notification: {
				...notification,
			},
		}
	}

	async list(
		input: NotificationInboxListInput,
	): Promise<NotificationInboxPage> {
		const matching = this.records
			.filter((record) => inScope(record, input))
			.filter((record) => matchesFilter(record, input))
			.filter((record) =>
				input.archived_only
					? record.dismissed_at !== null
					: input.include_dismissed || record.dismissed_at === null,
			)
			.filter((record) => !input.unread_only || record.read_at === null)
			.reverse()
		const limit = Math.max(1, Math.floor(input.limit))
		const page = Math.max(1, Math.floor(input.page))
		const start = (page - 1) * limit

		return {
			items: matching.slice(start, start + limit).map((record) => ({
				...record,
			})),
			total: matching.length,
		}
	}

	async counts(
		input: NotificationInboxCountsInput,
	): Promise<NotificationInboxCounts> {
		const visible = this.records.filter(
			(record) =>
				inScope(record, input) &&
				matchesFilter(record, input) &&
				(record.dismissed_at !== null) === (input.archived_only === true),
		)

		return {
			total: visible.length,
			unread: visible.filter((record) => record.read_at === null).length,
		}
	}

	async countsMany({
		organization_ids,
		...input
	}: NotificationInboxCountsManyInput): Promise<
		NotificationInboxOrganizationCounts[]
	> {
		return Promise.all(
			[
				...new Set(organization_ids),
			].map(async (organization_id) => ({
				organization_id,
				...(await this.counts({
					...input,
					organization_id,
				})),
			})),
		)
	}

	async markRead(
		input: NotificationInboxTarget,
	): Promise<NotificationInboxRecord | undefined> {
		return this._change(input, (record) => {
			record.read_at ??= input.at
		})
	}

	async markUnread(
		input: NotificationInboxTarget,
	): Promise<NotificationInboxRecord | undefined> {
		return this._change(input, (record) => {
			record.read_at = null
		})
	}

	async dismiss(
		input: NotificationInboxTarget,
	): Promise<NotificationInboxRecord | undefined> {
		return this._change(input, (record) => {
			record.dismissed_at ??= input.at
		})
	}

	async unarchive(
		input: NotificationInboxTarget,
	): Promise<NotificationInboxRecord | undefined> {
		return this._change(input, (record) => {
			record.dismissed_at = null
		})
	}

	async markAllRead(
		input: NotificationInboxScope & {
			at: Date
		},
	): Promise<NotificationInboxCounts> {
		for (const record of this.records) {
			if (inScope(record, input) && record.read_at === null) {
				record.read_at = input.at
			}
		}

		return this.counts(input)
	}

	/** Forgets every row. */
	clear(): void {
		this.records.length = 0
		this._byKey.clear()
	}

	private _change(
		input: NotificationInboxTarget,
		change: (record: NotificationInboxRecord) => void,
	): NotificationInboxRecord | undefined {
		const record = this.records.find(
			(candidate) =>
				candidate.notification_id === input.notification_id &&
				inScope(candidate, input),
		)

		if (!record) {
			return undefined
		}

		change(record)

		return {
			...record,
		}
	}
}
