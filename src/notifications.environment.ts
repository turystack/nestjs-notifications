import { z } from 'zod'

import type { PushChannelOptions } from '@/push/platform.push-sender.js'
import type { RealtimeChannelOptions } from '@/realtime/realtime.factory.js'

const optionalText = z.string().trim().min(1).optional()

/** Apple's 10-character ids: the key's and the team's. */
const appleId = z
	.string()
	.trim()
	.regex(/^[A-Z0-9]{10}$/)
	.optional()

/**
 * The environment the lib reads, as a slice of the project's config
 * schema: spread its `shape` into `defineConfigSchema`. Every key is
 * optional — unset, each channel stays local — and `forRoot` fails the
 * boot on a combination it cannot use (`PUSH_DELIVERY=live` without a key,
 * a namespace no channel can name).
 *
 * @example
 * ```ts
 * export const configSchema = defineConfigSchema({
 *   ...notificationsEnvironmentSchema.shape,
 *   // the project's own keys
 * })
 * ```
 */
export const notificationsEnvironmentSchema = z.object({
	/** Each app's bundle id by audience: `member=com.acme.member,management=…`. */
	APNS_BUNDLE_IDS: z
		.string()
		.trim()
		.optional()
		.transform((value) =>
			value
				? Object.fromEntries(
						value.split(',').map((entry) => {
							const [audience = '', ...bundleId] = entry.split('=')
							return [
								audience.trim(),
								bundleId.join('=').trim(),
							]
						}),
					)
				: undefined,
		)
		.pipe(
			z
				.record(
					z.string().regex(/^[a-z][a-z0-9-]*$/),
					z.string().regex(/^[A-Za-z0-9.-]+$/),
				)
				.optional(),
		),
	/** APNs' environment: `production` (default) or `sandbox`. */
	APNS_ENVIRONMENT: z
		.enum([
			'production',
			'sandbox',
		])
		.optional(),
	APNS_KEY_ID: appleId,
	/** The `.p8` key's PEM; `\n` escapes are accepted. */
	APNS_PRIVATE_KEY: optionalText,
	APNS_TEAM_ID: appleId,
	EMAIL_FROM: optionalText,
	/** The service account key's JSON. */
	FCM_SERVICE_ACCOUNT: optionalText,
	KAPSO_API_KEY: optionalText,
	PUSH_DELIVERY: z
		.enum([
			'live',
			'local',
		])
		.optional(),
	/** The Event API's HTTP endpoint (`http://` or `https://`, ending in `/event`). */
	REALTIME_EVENTS_ENDPOINT: z.string().trim().url().optional(),
	/** The Event API's namespaces, comma-separated (`user,chat`). */
	REALTIME_EVENTS_NAMESPACES: z
		.string()
		.trim()
		.optional()
		.transform((value) =>
			value
				? value
						.split(',')
						.map((namespace) => namespace.trim())
						.filter((namespace) => namespace !== '')
				: undefined,
		)
		.pipe(
			z
				.array(z.string().regex(/^[A-Za-z0-9-]{1,50}$/))
				.min(1)
				.optional(),
		),
	/**
	 * The region the publish is signed for. Unset, it is read from the
	 * endpoint's AWS host; any other host (an emulator) needs it.
	 */
	REALTIME_EVENTS_REGION: optionalText,
	WHATSAPP_ACCESS_TOKEN: optionalText,
	WHATSAPP_DELIVERY: z
		.enum([
			'kapso',
			'local',
			'meta',
		])
		.optional(),
	WHATSAPP_PHONE_NUMBER_ID: optionalText,
})

/** The values of {@link notificationsEnvironmentSchema}, parsed. */
export type NotificationsEnvironment = z.output<
	typeof notificationsEnvironmentSchema
>

/**
 * The `push` option from the environment: APNs when its four keys are set,
 * FCM when its service account is.
 */
export function pushOptionsOf(
	environment: Partial<NotificationsEnvironment>,
): PushChannelOptions {
	const {
		APNS_BUNDLE_IDS,
		APNS_ENVIRONMENT,
		APNS_KEY_ID,
		APNS_PRIVATE_KEY,
		APNS_TEAM_ID,
		FCM_SERVICE_ACCOUNT,
		PUSH_DELIVERY,
	} = environment
	const hasApns = Boolean(
		APNS_BUNDLE_IDS && APNS_KEY_ID && APNS_PRIVATE_KEY && APNS_TEAM_ID,
	)

	return {
		...(hasApns && {
			apns: {
				bundleIds: APNS_BUNDLE_IDS as Record<string, string>,
				environment: APNS_ENVIRONMENT ?? 'production',
				keyId: APNS_KEY_ID as string,
				privateKey: APNS_PRIVATE_KEY as string,
				teamId: APNS_TEAM_ID as string,
			},
		}),
		delivery: PUSH_DELIVERY ?? 'local',
		...(FCM_SERVICE_ACCOUNT && {
			fcm: {
				serviceAccount: FCM_SERVICE_ACCOUNT,
			},
		}),
	}
}

/** The `realtime` option from the environment. */
export function realtimeOptionsOf(
	environment: Partial<NotificationsEnvironment>,
): RealtimeChannelOptions {
	return {
		...(environment.REALTIME_EVENTS_ENDPOINT && {
			endpoint: environment.REALTIME_EVENTS_ENDPOINT,
		}),
		...(environment.REALTIME_EVENTS_NAMESPACES && {
			namespaces: environment.REALTIME_EVENTS_NAMESPACES,
		}),
		...(environment.REALTIME_EVENTS_REGION && {
			region: environment.REALTIME_EVENTS_REGION,
		}),
	}
}
