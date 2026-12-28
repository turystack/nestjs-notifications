/** The service that delivers to a device: Apple's (APNs) or Google's (FCM). */
export type NotificationPushPlatform = 'apns' | 'fcm'

/** One device a person registered to receive push. */
export type NotificationPushDevice = {
	/** The app it was registered from: the audience of the route (`'member'`). */
	audience: string
	created_at: Date
	/** When a provider refused its token (uninstalled, expired); it no longer receives. */
	invalidated_at: Date | null
	platform: NotificationPushPlatform
	push_device_id: string
	/** When the person (or the app, on sign-out) revoked it. */
	revoked_at: Date | null
	/**
	 * The sign-in it was registered in; `null` when the token carried none.
	 * The device stops receiving when that session ends (`revokeBySession`).
	 */
	session_id: string | null
	/** The provider's token for this device. */
	token: string
	user_id: string
}

/** What registering a device takes — the route `POST /notification-push-devices`. */
export type NotificationPushDeviceRegistration = {
	/** The instant of the registration. */
	at: Date
	/** The app that registers it: the audience of the route (`'member'`). */
	audience: string
	platform: NotificationPushPlatform
	/** The sign-in that registers it, when the token names one. */
	session_id?: string | null
	token: string
	user_id: string
}

/**
 * The devices people registered. Implemented in memory here and by the
 * `/postgresql` tables; provided under `NOTIFICATION_PUSH_DEVICE_STORE`.
 */
export interface NotificationPushDeviceStore {
	/** The person's devices that still receive: neither revoked nor invalidated. */
	findActiveByUser(input: {
		user_id: string
	}): Promise<readonly NotificationPushDevice[]>
	/**
	 * Registers a token for the person. The same platform and token is one
	 * device: registered again (by the same person or another one signing in
	 * on that phone), it moves to that person and becomes active again.
	 */
	register(
		input: NotificationPushDeviceRegistration,
	): Promise<NotificationPushDevice>
	/** Revokes one of the person's devices; `undefined` when the person has no such device. */
	revoke(input: {
		at: Date
		push_device_id: string
		user_id: string
	}): Promise<NotificationPushDevice | undefined>
	/**
	 * Revokes the devices registered in one of the person's sessions, and
	 * answers how many. A phone signed in again since then is registered in
	 * the new session, so it keeps receiving.
	 */
	revokeBySession(input: {
		at: Date
		session_id: string
		user_id: string
	}): Promise<number>
	/** A provider refused the device's token: it stops receiving, the row stays. */
	markInvalid(input: {
		at: Date
		push_device_id: string
		/** The provider's code: `Unregistered`, `BadDeviceToken`, `UNREGISTERED`. */
		reason: string
	}): Promise<void>
}

/** One push to one device, as the worker built it. */
export type NotificationPushMessage = {
	body: string
	device: NotificationPushDevice
	/** The inbox row it announces, when the topic has the inbox. */
	notification_id: string | null
	/** The app path a tap opens; `null` for the app's home. */
	open: string | null
	title: string
	topic: string
}

/**
 * What a sender reports: `sent`, or `invalid_token` — the provider said the
 * token will never work again (the worker marks the device and moves on;
 * the batch does not fail). Any other failure throws, and the delivery is
 * retried.
 */
export type NotificationPushResult =
	| {
			outcome: 'invalid_token'
			/** The provider's code. */
			reason: string
	  }
	| {
			outcome: 'sent'
			/** The provider's id: APNs `apns-id`, FCM's message name. */
			provider_message_id: string | null
	  }

/**
 * Sends one push. Implemented by the local push outbox here and by the
 * APNs and FCM senders of `/push`; provided under `NOTIFICATION_PUSH_SENDER`.
 */
export interface NotificationPushSender {
	/** `'apns'`, `'fcm'`, `'memory'` — logged with every push. */
	readonly name: string
	send(message: NotificationPushMessage): Promise<NotificationPushResult>
}
