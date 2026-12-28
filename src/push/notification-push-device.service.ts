import { Inject, Injectable } from '@nestjs/common'

import { NOTIFICATIONS_RUNTIME } from '@/notifications.constants.js'
import { NotificationPushDeviceNotFoundError } from '@/notifications.errors.js'
import type { NotificationsRuntime } from '@/notifications.runtime.js'

import type {
	NotificationPushDevice,
	NotificationPushPlatform,
} from '@/push/push.types.js'

/**
 * A person's push devices, as the device routes register and revoke them:
 * the app registers its token after the person allows notifications. The
 * project calls `revokeBySession` when a session ends — sign-out, password
 * change, revoked elsewhere. Global, next to `NotificationService`.
 */
@Injectable()
export class NotificationPushDeviceService {
	constructor(
		@Inject(NOTIFICATIONS_RUNTIME)
		private readonly _runtime: NotificationsRuntime,
	) {}

	/** Registers the token for the person — the same token moves to them, active. */
	register(input: {
		audience: string
		platform: NotificationPushPlatform
		session_id?: string | null
		token: string
		user_id: string
	}): Promise<NotificationPushDevice> {
		return this._runtime.stores().pushDevices.register({
			...input,
			at: this._runtime.clock(),
		})
	}

	/** @throws {NotificationPushDeviceNotFoundError} for a device the person does not have. */
	async revoke(input: {
		push_device_id: string
		user_id: string
	}): Promise<NotificationPushDevice> {
		const revoked = await this._runtime.stores().pushDevices.revoke({
			...input,
			at: this._runtime.clock(),
		})

		if (!revoked) {
			throw new NotificationPushDeviceNotFoundError(input.push_device_id)
		}

		return revoked
	}

	/**
	 * Revokes the devices registered in a session that ended, and answers how
	 * many: none when the phone signed in again since then.
	 */
	revokeBySession(input: {
		session_id: string
		user_id: string
	}): Promise<number> {
		return this._runtime.stores().pushDevices.revokeBySession({
			...input,
			at: this._runtime.clock(),
		})
	}
}
