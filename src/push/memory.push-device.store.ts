import type {
	NotificationPushDevice,
	NotificationPushDeviceRegistration,
	NotificationPushDeviceStore,
} from '@/push/push.types.js'

/**
 * The devices in this process' memory: the default of an app without the
 * `/postgresql` tables, and the store a test registers devices on. Ids are
 * `push-device-<n>`.
 */
export class MemoryNotificationPushDeviceStore
	implements NotificationPushDeviceStore
{
	/** Every device, in the order it was first registered. */
	readonly devices: NotificationPushDevice[] = []
	private _registered = 0

	async findActiveByUser(input: {
		user_id: string
	}): Promise<readonly NotificationPushDevice[]> {
		return this.devices
			.filter(
				(device) =>
					device.user_id === input.user_id &&
					device.revoked_at === null &&
					device.invalidated_at === null,
			)
			.map((device) => ({
				...device,
			}))
	}

	async register(
		input: NotificationPushDeviceRegistration,
	): Promise<NotificationPushDevice> {
		const existing = this.devices.find(
			(device) =>
				device.platform === input.platform && device.token === input.token,
		)

		if (existing) {
			existing.audience = input.audience
			existing.invalidated_at = null
			existing.revoked_at = null
			existing.session_id = input.session_id ?? null
			existing.user_id = input.user_id

			return {
				...existing,
			}
		}

		this._registered += 1

		const device: NotificationPushDevice = {
			audience: input.audience,
			created_at: input.at,
			invalidated_at: null,
			platform: input.platform,
			push_device_id: `push-device-${this._registered}`,
			revoked_at: null,
			session_id: input.session_id ?? null,
			token: input.token,
			user_id: input.user_id,
		}

		this.devices.push(device)

		return {
			...device,
		}
	}

	async revoke(input: {
		at: Date
		push_device_id: string
		user_id: string
	}): Promise<NotificationPushDevice | undefined> {
		const device = this.devices.find(
			(candidate) =>
				candidate.push_device_id === input.push_device_id &&
				candidate.user_id === input.user_id,
		)

		if (!device) {
			return undefined
		}

		device.revoked_at ??= input.at

		return {
			...device,
		}
	}

	async revokeBySession(input: {
		at: Date
		session_id: string
		user_id: string
	}): Promise<number> {
		const devices = this.devices.filter(
			(device) =>
				device.session_id === input.session_id &&
				device.user_id === input.user_id &&
				device.revoked_at === null,
		)

		for (const device of devices) {
			device.revoked_at = input.at
		}

		return devices.length
	}

	async markInvalid(input: {
		at: Date
		push_device_id: string
		reason: string
	}): Promise<void> {
		const device = this.devices.find(
			(candidate) => candidate.push_device_id === input.push_device_id,
		)

		if (device) {
			device.invalidated_at ??= input.at
		}
	}

	/** Forgets every device. */
	clear(): void {
		this.devices.length = 0
	}
}
