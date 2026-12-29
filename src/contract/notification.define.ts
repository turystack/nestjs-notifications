import type { NotificationAlertSource } from '@/alert/alert.define.js'
import {
	checkExamples,
	type NotificationExample,
} from '@/contract/notification.examples.js'
import {
	type NotificationAudienceRoutesOptions,
	type NotificationOperationId,
	type NotificationOrganizationSource,
	type NotificationRoutesOptions,
	planNotificationRoutes,
} from '@/contract/notification.routes.js'
import {
	joinNotificationDomains,
	type NotificationDomain,
} from '@/topic/notification-domains.js'
import type { AnyTopic } from '@/topic/topic.define.js'

/** The key each route asks for, after the namespace, by what an audience serves. */
const FEATURE_KEYS = {
	alerts: {
		listNotificationAlerts: 'notification_alert.read',
	},
	inbox: {
		countNotifications: 'notification.read',
		dismissNotification: 'notification.update',
		listNotifications: 'notification.read',
		markAllNotificationsRead: 'notification.update',
		markNotificationRead: 'notification.update',
		markNotificationUnread: 'notification.update',
		unarchiveNotification: 'notification.update',
	},
	preferences: {
		listNotificationPreferences: 'notification_preference.read',
		updateNotificationPreferences: 'notification_preference.update',
	},
	push: {
		registerNotificationPushDevice: 'notification_push_device.register',
		revokeNotificationPushDevice: 'notification_push_device.revoke',
	},
} as const satisfies Record<
	string,
	Partial<Record<NotificationOperationId, string>>
>

type FeatureKeys = typeof FEATURE_KEYS

/** What an audience may serve: a group of routes and the keys they ask for. */
export type NotificationFeature = keyof FeatureKeys

/** The keys a feature asks for, without the namespace. */
type KeysOf<TFeature extends NotificationFeature> = {
	[Feature in TFeature]: FeatureKeys[Feature][keyof FeatureKeys[Feature]]
}[TFeature] &
	string

/** An audience with its own keys and topics. */
export type NotificationAudienceDefinition = {
	/** What its reads show in the Design. */
	example?: NotificationExample
	/**
	 * What precedes `:` in its permission keys. Default: the audience's own
	 * name.
	 */
	namespace?: string
	/** Where the organization comes from. Unset, none. */
	organization?: NotificationOrganizationSource
	serves: readonly NotificationFeature[]
	/** Whose topics it shows. Default: its own; `null`, every topic. */
	topicAudience?: string | null
	version?: number
}

/**
 * Another app of an audience already declared — the same keys, topics,
 * preferences and organization, with push devices of its own when `push`.
 */
export type NotificationAudienceLike<TAudience extends string = string> = {
	/** What its reads show in the Design; none of the other audience's. */
	example?: NotificationExample
	like: TAudience
	push?: boolean
}

type AudienceInput =
	| NotificationAudienceDefinition
	| NotificationAudienceLike
	| readonly NotificationFeature[]

type ServedBy<TInput> = TInput extends readonly NotificationFeature[]
	? TInput[number]
	: TInput extends {
				serves: readonly (infer Feature extends NotificationFeature)[]
			}
		? Feature
		: never

type NamespaceOf<TAudience, TInput> = TInput extends {
	namespace: infer Namespace extends string
}
	? Namespace
	: TAudience & string

/** The keys an audience's routes ask for. */
type NeededBy<TAudience, TInput, TAudiences> = TInput extends {
	like: infer Other extends keyof TAudiences
}
	?
			| `${NamespaceOf<Other, TAudiences[Other]>}:${KeysOf<ServedBy<TAudiences[Other]>>}`
			| (TInput extends {
					push: true
			  }
					? `${NamespaceOf<Other, TAudiences[Other]>}:${KeysOf<'push'>}`
					: never)
	: `${NamespaceOf<TAudience, TInput>}:${KeysOf<ServedBy<TInput>>}`

/**
 * What a declaration must also be: nothing more when the catalogue holds every
 * key, else a property that names the ones it lacks.
 */
type Checked<TAudiences, TPermission extends string> = {
	[Audience in keyof TAudiences]: [
		Exclude<NeededBy<Audience, TAudiences[Audience], TAudiences>, TPermission>,
	] extends [
		never,
	]
		? unknown
		: {
				keysMissingInTheCatalogue: Exclude<
					NeededBy<Audience, TAudiences[Audience], TAudiences>,
					TPermission
				>
			}
}

/** What {@link defineNotifications} gives back: one object for the module, the routes and the contract. */
export type Notifications<
	TAudience extends string = string,
	TPermission extends string = string,
> = {
	readonly alertSources: readonly NotificationAlertSource[]
	readonly audiences: Readonly<
		Record<TAudience, NotificationAudienceRoutesOptions<TPermission>>
	>
	/** See {@link notificationInboxOf}. */
	readonly inboxOf: (audience: TAudience) => NotificationInbox
	readonly topics: readonly AnyTopic[]
}

/** The part of the inbox one audience shows, as `NotificationService` filters by it. */
export type NotificationInbox = {
	audience: string | null
	topics: string[]
}

/**
 * The part of the inbox an audience's routes answer, for a count made outside
 * them: a badge per organization, a digest. Every topic, `topics` is empty only
 * when the options name none.
 *
 * @throws on an audience the options do not declare.
 */
export function notificationInboxOf(
	options: NotificationRoutesOptions,
	audience: string,
): NotificationInbox {
	const plan = planNotificationRoutes(options).find(
		(candidate) => candidate.audience === audience,
	)

	if (!plan) {
		throw new Error(
			`[notifications] no routes are declared for the audience "${audience}"`,
		)
	}

	return {
		audience: plan.topicAudience,
		topics: [
			...(plan.topicCategories?.keys() ?? []),
		],
	}
}

function permissionsOf(
	namespace: string,
	features: readonly NotificationFeature[],
): Record<string, string> {
	return Object.fromEntries(
		features.flatMap((feature) =>
			Object.entries(FEATURE_KEYS[feature]).map(([operationId, key]) => [
				operationId,
				`${namespace}:${key}`,
			]),
		),
	)
}

function definitionOf(
	input: NotificationAudienceDefinition | readonly NotificationFeature[],
): NotificationAudienceDefinition {
	return 'serves' in input
		? input
		: {
				serves: input,
			}
}

/** An audience's routes; `like` reads the other audience's declaration. */
function audienceRoutesOf(
	audience: string,
	inputs: Readonly<Record<string, AudienceInput>>,
): NotificationAudienceRoutesOptions {
	const input = inputs[audience] as AudienceInput
	const isLike = 'like' in input
	const source = isLike ? input.like : audience
	const declared = inputs[source]

	if (declared === undefined || (isLike && 'like' in declared)) {
		throw new Error(
			`[notifications] "${audience}" is like "${source}", which declares no routes of its own`,
		)
	}

	const {
		namespace = source,
		organization,
		serves,
		topicAudience = source,
		version,
	} = definitionOf(
		declared as NotificationAudienceDefinition | readonly NotificationFeature[],
	)
	const features: NotificationFeature[] = [
		...serves,
		...(isLike && input.push
			? [
					'push' as const,
				]
			: []),
	]

	const example = isLike
		? input.example
		: definitionOf(input as NotificationAudienceDefinition).example

	return {
		...(example && {
			example,
		}),
		...(organization && {
			organization,
		}),
		permissions: permissionsOf(namespace, features),
		topicAudience,
		...(version !== undefined && {
			version,
		}),
	}
}

/**
 * Everything a project says about its notifications, in one place: which
 * domains notify, and what each app serves. The permission of each route
 * follows from the app's namespace — `<namespace>:notification.read` and
 * `.update` for the inbox, `notification_preference.read` and `.update`,
 * `notification_push_device.register` and `.revoke`,
 * `notification_alert.read` — so no key is written by hand, and one missing in
 * `permissions` does not compile.
 *
 * The result is what `NotificationsModule.forRoot` (`topics`, `alertSources`),
 * `NotificationRoutesModule.register` and `notificationRoutes` take, so the
 * contract and the API read one declaration.
 *
 * @throws as `planNotificationRoutes` and `joinNotificationDomains` do, and on
 * a key `permissions` lacks.
 *
 * @example
 * ```ts
 * export const notifications = defineNotifications({
 *   audiences: {
 *     backoffice: ['inbox'],
 *     console: { organization: 'session', serves: ['inbox', 'preferences', 'alerts'] },
 *     management: { like: 'console', push: true },
 *     member: { namespace: 'customer', organization: 'query', serves: ['inbox', 'push'] },
 *   },
 *   domains: [iamNotifications, billingNotifications],
 *   permissions: PERMISSION_KEYS,
 * })
 * ```
 */
export function defineNotifications<
	const TAudiences extends Readonly<Record<string, AudienceInput>>,
	const TPermission extends string,
>(definition: {
	audiences: TAudiences & Checked<TAudiences, NoInfer<TPermission>>
	domains: readonly NotificationDomain[]
	/** Every permission key of the project. */
	permissions: readonly TPermission[]
}): Notifications<keyof TAudiences & string, TPermission> {
	const inputs: Readonly<Record<string, AudienceInput>> = definition.audiences
	const catalogue: ReadonlySet<string> = new Set(definition.permissions)
	const audiences = Object.fromEntries(
		Object.keys(inputs).map((audience) => [
			audience,
			audienceRoutesOf(audience, inputs),
		]),
	)

	for (const [audience, { permissions }] of Object.entries(audiences)) {
		const missing = [
			...new Set(Object.values(permissions)),
		].filter((key) => !catalogue.has(key))

		if (missing.length > 0) {
			throw new Error(
				`[notifications] "${audience}" needs ${missing.join(', ')}, which the project's permissions do not declare`,
			)
		}
	}

	const options = {
		...joinNotificationDomains(definition.domains),
		audiences,
	}

	planNotificationRoutes(options)
	checkExamples(options)

	return {
		...options,
		inboxOf: (audience) => notificationInboxOf(options, audience),
	} as Notifications<keyof TAudiences & string, TPermission>
}
