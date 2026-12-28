import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@turystack/nestjs-database'

import type { NotificationChannel } from '@/notifications.constants.js'

import { NOTIFICATION_PREFERENCE_TABLE } from '@/postgresql/notification.tables.js'
import {
	type NotificationOperators,
	type NotificationRepository,
	textOf,
} from '@/postgresql/postgresql.repository.js'
import type {
	NotificationPreference,
	NotificationPreferenceStore,
	NotificationPreferenceStoredChoice,
} from '@/preference/preference.store.js'

function preferenceOf(row: unknown): NotificationPreference {
	const value = row as Record<string, unknown>

	return {
		audience: textOf(value.audience),
		category: String(value.category),
		channel: value.channel as NotificationChannel,
		enabled: value.enabled === true,
		organization_id: textOf(value.organization_id),
		user_id: String(value.user_id),
	}
}

/** The person's own choices, and those of the organization when one is asked for. */
function ofOrganization(
	fields: Record<string, unknown>,
	organizationId: string | null | undefined,
	{ eq, isNull, or }: NotificationOperators,
): unknown {
	return organizationId
		? or(
				isNull(fields.organization_id),
				eq(fields.organization_id, organizationId),
			)
		: isNull(fields.organization_id)
}

/**
 * The choices on the `notification_preference` table: one row per person,
 * organization (null: their own), audience (null: the topics of every app),
 * category and channel a person changed; a missing row is on.
 */
@Injectable()
export class PostgresqlNotificationPreferenceStore
	implements NotificationPreferenceStore
{
	constructor(
		@InjectRepository(NOTIFICATION_PREFERENCE_TABLE)
		private readonly notificationPreferenceRepository: NotificationRepository,
	) {}

	async findByUsers(input: {
		audience: string | null
		category: string
		organization_id?: string | null
		user_ids: readonly string[]
	}): Promise<readonly NotificationPreference[]> {
		if (input.user_ids.length === 0) {
			return []
		}

		const rows = await this.notificationPreferenceRepository.findMany({
			where: (fields, operators) =>
				operators.and(
					input.audience === null
						? operators.isNull(fields.audience)
						: operators.eq(fields.audience, input.audience),
					operators.eq(fields.category, input.category),
					operators.inArray(fields.user_id, input.user_ids),
					ofOrganization(fields, input.organization_id, operators),
				),
		})

		return rows.map(preferenceOf)
	}

	async findByUser(input: {
		organization_id?: string | null
		user_id: string
	}): Promise<readonly NotificationPreference[]> {
		const rows = await this.notificationPreferenceRepository.findMany({
			where: (fields, operators) =>
				operators.and(
					operators.eq(fields.user_id, input.user_id),
					ofOrganization(fields, input.organization_id, operators),
				),
		})

		return rows.map(preferenceOf)
	}

	/**
	 * One `INSERT … ON CONFLICT (user_id, organization_id, audience,
	 * category, channel) DO UPDATE` for every choice: all saved, or none. A
	 * choice repeated in the call keeps the last one. The rows go in one
	 * order whatever the call's, so two saves at once wait for each other
	 * instead of deadlocking.
	 */
	async save(input: {
		choices: readonly NotificationPreferenceStoredChoice[]
		organization_id?: string | null
		user_id: string
	}): Promise<void> {
		const byKey = new Map<string, NotificationPreferenceStoredChoice>()

		for (const choice of input.choices) {
			byKey.set(
				`${choice.audience ?? ''}\u0000${choice.category}\u0000${choice.channel}`,
				choice,
			)
		}

		if (byKey.size === 0) {
			return
		}

		await this.notificationPreferenceRepository.upsertMany({
			data: [
				...byKey.keys(),
			]
				.sort()
				.map((key) => byKey.get(key) as NotificationPreferenceStoredChoice)
				.map((choice) => ({
					audience: choice.audience,
					category: choice.category,
					channel: choice.channel,
					enabled: choice.enabled,
					organization_id: input.organization_id ?? null,
					user_id: input.user_id,
				})),
			target: [
				'user_id',
				'organization_id',
				'audience',
				'category',
				'channel',
			],
		})
	}
}
