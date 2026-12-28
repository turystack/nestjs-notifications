import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@turystack/nestjs-database'

import { NOTIFICATION_PUSH_DEVICE_TABLE } from '@/postgresql/notification.tables.js'
import {
	instantOf,
	type NotificationRepository,
	type NotificationWhere,
	optionalInstantOf,
} from '@/postgresql/postgresql.repository.js'
import type {
	NotificationPushDevice,
	NotificationPushDeviceRegistration,
	NotificationPushDeviceStore,
	NotificationPushPlatform,
} from '@/push/push.types.js'

function deviceOf(row: unknown): NotificationPushDevice {
	const value = row as Record<string, unknown>

	return {
		audience: String(value.audience),
		created_at: instantOf(value.created_at),
		invalidated_at: optionalInstantOf(value.invalidated_at),
		platform: value.platform as NotificationPushPlatform,
		push_device_id: String(value.notification_push_device_id),
		revoked_at: optionalInstantOf(value.revoked_at),
		session_id: value.session_id === null ? null : String(value.session_id),
		token: String(value.token),
		user_id: String(value.user_id),
	}
}

/**
 * The devices on the `notification_push_device` table: one row per
 * platform and token. Registered again — by the same person, or by another
 * one signing in on that phone — the row moves to that person and becomes
 * active again; revoked or refused by the provider, it stays.
 */
@Injectable()
export class PostgresqlNotificationPushDeviceStore
	implements NotificationPushDeviceStore
{
	constructor(
		@InjectRepository(NOTIFICATION_PUSH_DEVICE_TABLE)
		private readonly notificationPushDeviceRepository: NotificationRepository,
	) {}

	async findActiveByUser(input: {
		user_id: string
	}): Promise<readonly NotificationPushDevice[]> {
		const rows = await this.notificationPushDeviceRepository.findMany({
			orderBy: (fields, { desc }) => [
				desc(fields.created_at),
			],
			where: (fields, { and, eq, isNull }) =>
				and(
					eq(fields.user_id, input.user_id),
					isNull(fields.revoked_at),
					isNull(fields.invalidated_at),
				),
		})

		return rows.map(deviceOf)
	}

	async register(
		input: NotificationPushDeviceRegistration,
	): Promise<NotificationPushDevice> {
		const row = await this.notificationPushDeviceRepository.upsert({
			data: {
				audience: input.audience,
				created_at: input.at,
				platform: input.platform,
				session_id: input.session_id ?? null,
				token: input.token,
				user_id: input.user_id,
			},
			set: {
				audience: input.audience,
				invalidated_at: null,
				invalidation_reason: null,
				revoked_at: null,
				session_id: input.session_id ?? null,
				user_id: input.user_id,
			},
			target: [
				'platform',
				'token',
			],
		})

		return deviceOf(row)
	}

	async revoke(input: {
		at: Date
		push_device_id: string
		user_id: string
	}): Promise<NotificationPushDevice | undefined> {
		const own: NotificationWhere = (fields, { and, eq }) =>
			and(
				eq(fields.notification_push_device_id, input.push_device_id),
				eq(fields.user_id, input.user_id),
			)

		// The first instant stays: revoked twice, a device keeps when.
		await this.notificationPushDeviceRepository.updateMany({
			data: {
				revoked_at: input.at,
			},
			where: (fields, operators) =>
				operators.and(
					own(fields, operators),
					operators.isNull(fields.revoked_at),
				),
		})

		const row = await this.notificationPushDeviceRepository.findFirst({
			where: own,
		})

		return row ? deviceOf(row) : undefined
	}

	async revokeBySession(input: {
		at: Date
		session_id: string
		user_id: string
	}): Promise<number> {
		const revoked = await this.notificationPushDeviceRepository.updateMany({
			data: {
				revoked_at: input.at,
			},
			where: (fields, { and, eq, isNull }) =>
				and(
					eq(fields.user_id, input.user_id),
					eq(fields.session_id, input.session_id),
					isNull(fields.revoked_at),
				),
		})

		return revoked.length
	}

	async markInvalid(input: {
		at: Date
		push_device_id: string
		reason: string
	}): Promise<void> {
		await this.notificationPushDeviceRepository.updateMany({
			data: {
				invalidated_at: input.at,
				invalidation_reason: input.reason,
			},
			where: (fields, { and, eq, isNull }) =>
				and(
					eq(fields.notification_push_device_id, input.push_device_id),
					isNull(fields.invalidated_at),
				),
		})
	}
}
