import type {
	NotificationPreference,
	NotificationPreferenceStore,
	NotificationPreferenceStoredChoice,
} from '@/preference/preference.store.js'

function keyOf(
	userId: string,
	organizationId: string | null,
	choice: NotificationPreferenceStoredChoice,
): string {
	return [
		userId,
		organizationId ?? '',
		choice.audience ?? '',
		choice.category,
		choice.channel,
	].join('\u0000')
}

/** The person's own choice, or one of the organization asked for. */
function ofOrganization(
	preference: NotificationPreference,
	organizationId: string | null | undefined,
): boolean {
	return (
		preference.organization_id === null ||
		preference.organization_id === (organizationId ?? null)
	)
}

/**
 * The choices in this process' memory: the default of an app without the
 * `/postgresql` tables (everyone has every channel on until they change
 * one), and the store `/testing` sets choices on.
 */
export class MemoryNotificationPreferenceStore
	implements NotificationPreferenceStore
{
	private readonly _choices = new Map<string, NotificationPreference>()

	async findByUsers(input: {
		audience: string | null
		category: string
		organization_id?: string | null
		user_ids: readonly string[]
	}): Promise<readonly NotificationPreference[]> {
		const userIds = new Set(input.user_ids)

		return [
			...this._choices.values(),
		]
			.filter(
				(preference) =>
					userIds.has(preference.user_id) &&
					preference.audience === input.audience &&
					preference.category === input.category &&
					ofOrganization(preference, input.organization_id),
			)
			.map((preference) => ({
				...preference,
			}))
	}

	async findByUser(input: {
		organization_id?: string | null
		user_id: string
	}): Promise<readonly NotificationPreference[]> {
		return [
			...this._choices.values(),
		]
			.filter(
				(preference) =>
					preference.user_id === input.user_id &&
					ofOrganization(preference, input.organization_id),
			)
			.map((preference) => ({
				...preference,
			}))
	}

	async save(input: {
		choices: readonly NotificationPreferenceStoredChoice[]
		organization_id?: string | null
		user_id: string
	}): Promise<void> {
		const organizationId = input.organization_id ?? null

		for (const choice of input.choices) {
			this._choices.set(keyOf(input.user_id, organizationId, choice), {
				audience: choice.audience,
				category: choice.category,
				channel: choice.channel,
				enabled: choice.enabled,
				organization_id: organizationId,
				user_id: input.user_id,
			})
		}
	}

	/** Forgets every choice. */
	clear(): void {
		this._choices.clear()
	}
}
