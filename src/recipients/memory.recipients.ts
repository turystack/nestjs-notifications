import type {
	NotificationRecipient,
	NotificationRecipientsPort,
} from '@/recipients/recipients.types.js'

/** Options of {@link MemoryNotificationRecipients}. */
export type MemoryNotificationRecipientsOptions = {
	/** The user ids of each organization's team. */
	organizations?: Readonly<Record<string, readonly string[]>>
	/** Who answers for each organization or workspace, by its id. */
	owners?: Readonly<Record<string, readonly string[]>>
	/**
	 * The permission keys each person holds, by user id. Set, a person it does
	 * not list holds none; unset, everyone holds every permission.
	 */
	permissions?: Readonly<Record<string, readonly string[]>>
	/** Every person the directory knows. */
	users?: readonly NotificationRecipient[]
	/** The user ids of each workspace's team. */
	workspaces?: Readonly<Record<string, readonly string[]>>
}

/**
 * A directory in memory: the `NotificationRecipientsPort` of a test, or of
 * a script without the app's tables. A team member it does not know as a
 * user is left out, as the app's adapter leaves out a deleted person.
 */
export class MemoryNotificationRecipients
	implements NotificationRecipientsPort
{
	private readonly _users = new Map<string, NotificationRecipient>()
	private readonly _organizations = new Map<string, readonly string[]>()
	private readonly _owners: Readonly<Record<string, readonly string[]>>
	private readonly _permissions:
		| Readonly<Record<string, readonly string[]>>
		| undefined
	private readonly _workspaces = new Map<string, readonly string[]>()

	constructor(options: MemoryNotificationRecipientsOptions = {}) {
		this._owners = options.owners ?? {}
		this._permissions = options.permissions

		for (const user of options.users ?? []) {
			this._users.set(user.user_id, user)
		}

		for (const [organizationId, userIds] of Object.entries(
			options.organizations ?? {},
		)) {
			this._organizations.set(organizationId, userIds)
		}

		for (const [workspaceId, userIds] of Object.entries(
			options.workspaces ?? {},
		)) {
			this._workspaces.set(workspaceId, userIds)
		}
	}

	/** Adds or replaces a person. */
	addUser(user: NotificationRecipient): void {
		this._users.set(user.user_id, user)
	}

	async findUsers(input: {
		user_ids: readonly string[]
	}): Promise<readonly NotificationRecipient[]> {
		return this._known(input.user_ids)
	}

	async findOrganizationTeam(input: {
		organization_id: string
		permission: string | null
	}): Promise<readonly NotificationRecipient[]> {
		return this._holding(
			this._organizations.get(input.organization_id) ?? [],
			input.permission,
		)
	}

	async findWorkspaceTeam(input: {
		permission: string | null
		workspace_id: string
	}): Promise<readonly NotificationRecipient[]> {
		return this._holding(
			this._workspaces.get(input.workspace_id) ?? [],
			input.permission,
		)
	}

	async findTeamOwners(input: {
		organization_id: string | null
		workspace_id: string | null
	}): Promise<readonly NotificationRecipient[]> {
		return this._known(
			this._owners[input.organization_id ?? ''] ??
				this._owners[input.workspace_id ?? ''] ??
				[],
		)
	}

	private _holding(
		userIds: readonly string[],
		permission: string | null,
	): NotificationRecipient[] {
		const permissions = this._permissions

		return this._known(
			permission === null || permissions === undefined
				? userIds
				: userIds.filter((userId) => permissions[userId]?.includes(permission)),
		)
	}

	private _known(userIds: readonly string[]): NotificationRecipient[] {
		return userIds
			.map((userId) => this._users.get(userId))
			.filter((user): user is NotificationRecipient => user !== undefined)
	}
}
