import { Inject, Injectable } from '@nestjs/common'

import { NOTIFICATIONS_RUNTIME } from '@/notifications.constants.js'
import { NotificationNotFoundError } from '@/notifications.errors.js'
import type { NotificationsRuntime } from '@/notifications.runtime.js'

import type {
	NotificationInboxCounts,
	NotificationInboxCountsInput,
	NotificationInboxCountsManyInput,
	NotificationInboxListInput,
	NotificationInboxOrganizationCounts,
	NotificationInboxPage,
	NotificationInboxRecord,
	NotificationInboxScope,
	NotificationInboxTarget,
} from '@/inbox/inbox.store.js'

/** One of the person's rows, as a route names it. */
export type NotificationInboxItem = NotificationInboxScope & {
	notification_id: string
}

/**
 * A person's inbox, as the routes of `/contract` (or the app's own) act on
 * it: through the inbox store the app provides (`NOTIFICATION_INBOX_STORE`),
 * stamped by the module's clock. Every call names the person; another
 * person's row is not found. Global, next to `NotificationService`.
 */
@Injectable()
export class NotificationInboxService {
	constructor(
		@Inject(NOTIFICATIONS_RUNTIME)
		private readonly _runtime: NotificationsRuntime,
	) {}

	/** A page of the person's rows, newest first. */
	list(input: NotificationInboxListInput): Promise<NotificationInboxPage> {
		return this._runtime.stores().inbox.list(input)
	}

	/** The badge: rows not dismissed — or only the dismissed — and those not read. */
	counts(
		input: NotificationInboxCountsInput,
	): Promise<NotificationInboxCounts> {
		return this._runtime.stores().inbox.counts(input)
	}

	/**
	 * The badge of each organization in one read, zero included — for a list of
	 * a person's organizations. Each counts the rows of no organization too, as
	 * `counts` does.
	 */
	countsMany(
		input: NotificationInboxCountsManyInput,
	): Promise<NotificationInboxOrganizationCounts[]> {
		return this._runtime.stores().inbox.countsMany(input)
	}

	/** @throws {NotificationNotFoundError} */
	markRead(input: NotificationInboxItem): Promise<NotificationInboxRecord> {
		return this._change(input, (target) =>
			this._runtime.stores().inbox.markRead(target),
		)
	}

	/** @throws {NotificationNotFoundError} */
	markUnread(input: NotificationInboxItem): Promise<NotificationInboxRecord> {
		return this._change(input, (target) =>
			this._runtime.stores().inbox.markUnread(target),
		)
	}

	/** Dismisses the row — it stays, out of the list. @throws {NotificationNotFoundError} */
	dismiss(input: NotificationInboxItem): Promise<NotificationInboxRecord> {
		return this._change(input, (target) =>
			this._runtime.stores().inbox.dismiss(target),
		)
	}

	/** Brings a dismissed row back to the list. @throws {NotificationNotFoundError} */
	unarchive(input: NotificationInboxItem): Promise<NotificationInboxRecord> {
		return this._change(input, (target) =>
			this._runtime.stores().inbox.unarchive(target),
		)
	}

	/** Marks every unread row of the scope read; answers the badge after. */
	markAllRead(input: NotificationInboxScope): Promise<NotificationInboxCounts> {
		return this._runtime.stores().inbox.markAllRead({
			...input,
			at: this._runtime.clock(),
		})
	}

	/** A row of another person or another app answers 404, unchanged. */
	private async _change(
		input: NotificationInboxItem,
		change: (
			target: NotificationInboxTarget,
		) => Promise<NotificationInboxRecord | undefined>,
	): Promise<NotificationInboxRecord> {
		const changed = await change({
			...input,
			at: this._runtime.clock(),
		})

		if (!changed) {
			throw new NotificationNotFoundError(input.notification_id)
		}

		return changed
	}
}
