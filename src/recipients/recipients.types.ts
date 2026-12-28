/**
 * Someone without an account (yet) — a sign-up code, an invitation, a new
 * address to confirm — listed by a `'listed'` topic's `send` in
 * `recipient_contacts`: reached only by e-mail and WhatsApp, never through
 * the inbox, push or preferences. At least one of `email` and `phone`.
 */
export type NotificationContact = {
	email?: string
	/** The language the message goes out in: the lib never guesses one. */
	locale: string
	/** Any international format: `'+55 (11) 98765-4321'`. */
	phone?: string
}

/**
 * One person as the app's port returns them: where to reach them and in
 * which language. `email` / `phone` are `null` when the person has none —
 * that channel is skipped for them.
 */
export type NotificationRecipient = {
	email: string | null
	/** The person's locale (`'pt-BR'`): every channel renders in it. */
	locale: string
	/** Any international format; the worker keeps its digits. */
	phone: string | null
	user_id: string
}

/**
 * The project's port that turns ids and teams into people. Implemented by
 * the app (an adapter over its IAM tables) and named in
 * `NotificationsModule.forRoot({ recipients })`; the worker calls it, never
 * `send` — for a `'team'` topic, and for the user ids a `'listed'` topic
 * or a recipient group names. A person it does not return is skipped
 * (deleted, deactivated).
 */
export interface NotificationRecipientsPort {
	/** The people of these ids that can still be notified. */
	findUsers(input: {
		user_ids: readonly string[]
	}): Promise<readonly NotificationRecipient[]>
	/**
	 * The team of an organization: who works in it and holds `permission`,
	 * decided as the app's own access check decides it; everyone who works in
	 * it when `permission` is null.
	 */
	findOrganizationTeam(input: {
		organization_id: string
		permission: string | null
	}): Promise<readonly NotificationRecipient[]>
	/**
	 * The team of a workspace (a location): who works there and holds
	 * `permission` there; everyone who works there when `permission` is null.
	 */
	findWorkspaceTeam(input: {
		permission: string | null
		workspace_id: string
	}): Promise<readonly NotificationRecipient[]>
	/**
	 * Who answers for the organization (its owners, its administrators),
	 * whatever they hold: who a **mandatory** team topic goes to when the team
	 * search found nobody, so a safety notice is never lost to a permission
	 * nobody has. `organization_id` is the notification's, null when the send
	 * named only the workspace.
	 */
	findTeamOwners(input: {
		organization_id: string | null
		workspace_id: string | null
	}): Promise<readonly NotificationRecipient[]>
}
