import {
	ApnsPushSender,
	type ApnsPushSenderOptions,
} from '@/push/apns.push-sender.js'
import {
	FcmPushSender,
	type FcmPushSenderOptions,
} from '@/push/fcm.push-sender.js'
import { PushProviderError } from '@/push/push.errors.js'
import type {
	NotificationPushMessage,
	NotificationPushPlatform,
	NotificationPushResult,
	NotificationPushSender,
} from '@/push/push.types.js'

/** Where pushes go: `local` keeps them in the local outbox, `live` sends them. */
export type PushDelivery = 'live' | 'local'

/** The push channel of `NotificationsModule.forRoot`. */
export type PushChannelOptions = {
	/** APNs' key, for devices registered as `apns`. */
	apns?: ApnsPushSenderOptions
	/**
	 * `PUSH_DELIVERY`: `local` (default) keeps every push in the local
	 * outbox; `live` sends through APNs and FCM.
	 */
	delivery?: PushDelivery
	/** FCM's service account, for devices registered as `fcm`. */
	fcm?: FcmPushSenderOptions
	/**
	 * The topics' audience each app shows, when it is not its own: an app
	 * `management` that shows the topics of `console` takes
	 * `{ management: 'console' }`; `null`, the topics of every audience. The
	 * same as `topicAudience` of the notification routes.
	 */
	topicAudiences?: Readonly<Record<string, string | null>>
}

/**
 * Sends each push through the provider of its device's platform: APNs for
 * `apns`, FCM for `fcm`. A platform without a sender throws
 * `PushProviderError` (`not_configured`): the delivery fails and is
 * retried, so a stage missing a key is seen in the DLQ, not silent.
 */
export class PlatformPushSender implements NotificationPushSender {
	readonly name = 'platform'

	constructor(
		private readonly _senders: Partial<
			Record<NotificationPushPlatform, NotificationPushSender>
		>,
	) {}

	send(message: NotificationPushMessage): Promise<NotificationPushResult> {
		const platform = message.device.platform
		const sender = Object.hasOwn(this._senders, platform)
			? this._senders[platform]
			: undefined

		if (!sender) {
			return Promise.reject(
				new PushProviderError(String(platform), 'not_configured', null),
			)
		}

		return sender.send(message)
	}

	/** Closes the senders that hold a connection (APNs). */
	close(): void {
		for (const sender of Object.values(this._senders)) {
			;(
				sender as {
					close?: () => void
				}
			).close?.()
		}
	}
}

/**
 * The sender `push` options name: `undefined` for `local` delivery (the
 * module keeps the local outbox), a {@link PlatformPushSender} over APNs
 * and FCM — each when its key is set — for `live`.
 *
 * @throws {Error} on a `delivery` that is neither `local` nor `live`, `live`
 * with neither provider, or a provider's key it cannot use.
 */
export function createPushSender(
	options: PushChannelOptions | undefined,
): PlatformPushSender | undefined {
	const delivery = options?.delivery ?? 'local'

	if (delivery !== 'local' && delivery !== 'live') {
		throw new Error(
			`[push] delivery "${String(delivery)}" is neither local nor live (PUSH_DELIVERY)`,
		)
	}

	if (delivery === 'local') {
		return undefined
	}

	const senders: Partial<
		Record<NotificationPushPlatform, NotificationPushSender>
	> = {
		...(options?.apns && {
			apns: new ApnsPushSender(options.apns),
		}),
		...(options?.fcm && {
			fcm: new FcmPushSender(options.fcm),
		}),
	}

	if (Object.keys(senders).length === 0) {
		throw new Error(
			'[push] PUSH_DELIVERY=live needs APNs (APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY, APNS_BUNDLE_IDS) or FCM (FCM_SERVICE_ACCOUNT)',
		)
	}

	return new PlatformPushSender(senders)
}
