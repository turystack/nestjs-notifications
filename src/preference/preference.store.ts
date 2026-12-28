import type { NotificationChannel } from '@/notifications.constants.js'

/**
 * A person's choice for one category on one channel, for the topics of one
 * `audience`: their own (`organization_id` null), or for one organization,
 * where it overrides their own.
 */
export type NotificationPreference = {
	/**
	 * The `audience` of the topics it applies to; `null` — the topics of
	 * every app, and only those.
	 */
	audience: string | null
	category: string
	channel: NotificationChannel
	enabled: boolean
	/** The organization the choice is for; `null` — the person's own, everywhere. */
	organization_id: string | null
	user_id: string
}

/** One choice as a person changes it: the category and channel, on or off. */
export type NotificationPreferenceChoice = {
	category: string
	channel: NotificationChannel
	enabled: boolean
}

/**
 * One choice as it is stored: a person's, for the topics of one audience.
 * Two apps may use one category for different topics, so a switch turned
 * off in one says nothing of the other.
 */
export type NotificationPreferenceStoredChoice =
	NotificationPreferenceChoice & {
		/** The topics' `audience`; `null`, the topics of every app. */
		audience: string | null
	}

/**
 * The choices people made. Only what a person changed is stored: a
 * category and channel without a row is on, and a choice for an
 * organization overrides the person's own there. Implemented in memory here and
 * by the `/postgresql` tables; provided under
 * `NOTIFICATION_PREFERENCE_STORE`.
 */
export interface NotificationPreferenceStore {
	/**
	 * The stored choices of these people for one category of the topics of
	 * exactly that `audience` (`null`: those of every app) — what the worker
	 * reads: their own, and those of `organization_id` when set.
	 */
	findByUsers(input: {
		audience: string | null
		category: string
		organization_id?: string | null
		user_ids: readonly string[]
	}): Promise<readonly NotificationPreference[]>
	/**
	 * The stored choices of one person, of every audience — what the
	 * preferences route reads: their own, and those of `organization_id`
	 * when set.
	 */
	findByUser(input: {
		organization_id?: string | null
		user_id: string
	}): Promise<readonly NotificationPreference[]>
	/**
	 * Stores the choices, each replacing the one of its audience, category
	 * and channel for that organization — unset or `null`, the person's own.
	 */
	save(input: {
		choices: readonly NotificationPreferenceStoredChoice[]
		organization_id?: string | null
		user_id: string
	}): Promise<void>
}
