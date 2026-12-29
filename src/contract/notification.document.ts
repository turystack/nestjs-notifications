import {
	type ContractRoute,
	contractDocument,
	defineContract,
	defineRoute,
} from '@turystack/nestjs-server/contract'
import { z } from 'zod'

import {
	carriedKeysOf,
	shapeOf,
	sharedShapeOf,
} from '@/contract/notification.keys.js'
import {
	type NotificationRoutesOptions,
	planNotificationRoutes,
} from '@/contract/notification.routes.js'
import { USER_REALTIME_NAMESPACE } from '@/realtime/realtime.publisher.js'

const USER_CHANNEL = `/${USER_REALTIME_NAMESPACE}/{user_id}`
const CHANNEL_NAMING =
	'In a channel name, every _ of an id becomes -: usr_1a is /user/usr-1a'

/** What the realtime sends on a channel: an object whose `type` is a literal. */
export type NotificationRealtimeEventDefinition = {
	/** The channel as the app subscribes to it: `/chat/conversation/{conversation_id}`. */
	channel: string
	schema: z.ZodObject<
		{
			type: z.ZodLiteral<string>
		} & z.ZodRawShape
	>
}

export type NotificationDocumentOptions = {
	/** The audiences whose document says it; a native app's. Default: every one. */
	audiences?: readonly string[]
	/**
	 * What the app hears on its realtime connection. `notification.created`, on
	 * the person's own channel, is there already.
	 */
	realtime?: {
		/** The name of each channel besides `user`: `{ conversation: '/chat/…' }`. */
		channels?: Readonly<Record<string, string>>
		/** What a key several events carry means in all of them. */
		descriptions?: Readonly<Record<string, string>>
		events?: readonly NotificationRealtimeEventDefinition[]
	}
}

/** What an open inbox hears when something of a topic arrives. */
const NOTIFICATION_CREATED: NotificationRealtimeEventDefinition = {
	channel: USER_CHANNEL,
	schema: z.object({
		audience: z.string().nullable().meta({
			description: 'App that shows it; null for every app',
			example: 'member',
		}),
		category: z.string().meta({
			description: 'Preference category',
			example: 'service',
		}),
		notification_id: z.string().meta({
			description: 'Notification to read again',
			example: 'ntf_00VdDB0dsU6VR8YL7XH7stf4',
		}),
		organization_id: z.string().nullable().meta({
			description: 'Organization it belongs to; null for none',
			example: null,
		}),
		topic: z.string().meta({
			description: 'Topic of the notification',
			example: 'service.request_accepted',
		}),
		type: z.literal('notification.created'),
		workspace_id: z.string().nullable().meta({
			description: 'Location it belongs to; null for none',
			example: null,
		}),
	}),
}

const typeOf = ({ schema }: NotificationRealtimeEventDefinition): string =>
	schema.shape.type.value

/** The models a response adds to a document: what is left without those of any route. */
function schemasOf(response: z.ZodType): Record<string, unknown> {
	// The schemas are the project's zod; `defineRoute` reads them as its own.
	const define = defineRoute as (
		input: Record<string, unknown>,
	) => ContractRoute
	const componentsWith = (published: z.ZodType) =>
		contractDocument(
			defineContract({
				routes: [
					define({
						audience: 'realtime',
						method: 'GET',
						mocks: {
							default: () => ({}),
						},
						operationId: 'readRealtimeEvent',
						path: 'events',
						response: published,
						summary: 'Read Realtime Event',
						tag: 'Realtime',
					}),
				],
				title: 'Realtime',
			}),
			'realtime',
		).components.schemas as Record<string, unknown>
	const shared = componentsWith(z.object({}))

	return Object.fromEntries(
		Object.entries(componentsWith(response)).filter(
			([name]) => !Object.hasOwn(shared, name),
		),
	)
}

/** What the realtime adds to a document, the same for every audience. */
function realtimeOf({
	channels = {},
	descriptions = {},
	events = [],
}: NonNullable<NotificationDocumentOptions['realtime']>) {
	const published = [
		NOTIFICATION_CREATED,
		...events,
	]
	const types = published.map(typeOf)
	const repeated = types.find((type, index) => types.indexOf(type) !== index)

	if (repeated !== undefined) {
		throw new Error(
			`[notifications] the realtime event "${repeated}" is declared twice`,
		)
	}

	// One shape with `type` always there: an app that does not know a new type
	// still reads it, and ignores it.
	const event = z
		.looseObject({
			...sharedShapeOf(
				published.map(({ schema }) => shapeOf(schema)),
				descriptions,
			),
			type: z
				.enum(
					types as [
						string,
						...string[],
					],
				)
				.meta({
					description: 'What happened; ignore one the app does not know',
					example: types.at(1) ?? types[0],
				}),
		})
		.meta({
			description: 'What the realtime sends: a type and ids, never the content',
			id: 'RealtimeEvent',
		})
	const named: Record<string, string> = {
		...channels,
		user: USER_CHANNEL,
	}

	return {
		schemas: schemasOf(event),
		'x-realtime': {
			channel_naming: CHANNEL_NAMING,
			channels: Object.fromEntries(
				Object.keys(named)
					.sort()
					.map((name) => [
						name,
						named[name],
					]),
			),
			event: {
				$ref: '#/components/schemas/RealtimeEvent',
			},
			types: Object.fromEntries(
				published.map((definition) => [
					typeOf(definition),
					{
						channel: definition.channel,
						...carriedKeysOf(shapeOf(definition.schema)),
					},
				]),
			),
		},
	}
}

/**
 * What the document of an app says about its notifications beyond the routes,
 * for `defineContract({ document })`:
 *
 * - `x-notices` — the keys each topic's `payload` and each alert's `variables`
 *   carry, and which are never missing. Both stay open objects in the schema: a
 *   generated native model drops the keys it does not know, and an app older
 *   than a topic must still read it;
 * - `x-realtime`, with `realtime` — each event the app hears, its channel and
 *   its keys, and the one `RealtimeEvent` model that reads them all. The
 *   address of the connection is the environment's, not a route.
 *
 * @example
 * ```ts
 * defineContract({
 *   document: notificationDocument(notifications, {
 *     audiences: ['member'],
 *     realtime: {
 *       channels: { conversation: CONVERSATION },
 *       events: [{ channel: CONVERSATION, schema: messageCreated }],
 *     },
 *   }),
 *   routes: notificationRoutes(notifications),
 *   title: 'Acme',
 * })
 * ```
 */
export function notificationDocument(
	options: NotificationRoutesOptions,
	{ audiences, realtime }: NotificationDocumentOptions = {},
) {
	const plans = new Map(
		planNotificationRoutes(options).map((plan) => [
			plan.audience,
			plan,
		]),
	)
	const unknown = audiences?.find((audience) => !plans.has(audience))

	if (unknown !== undefined) {
		throw new Error(
			`[notifications] no routes are declared for the audience "${unknown}"`,
		)
	}

	const said = realtime && realtimeOf(realtime)

	return <
		TDocument extends {
			components: {
				schemas: Record<string, unknown>
			}
		},
	>(
		document: TDocument,
		audience: string,
	): TDocument => {
		const plan = plans.get(audience)

		if (!plan || audiences?.includes(audience) === false) {
			return document
		}

		return {
			...document,
			...(said && {
				components: {
					...document.components,
					schemas: {
						...document.components.schemas,
						...said.schemas,
					},
				},
			}),
			'x-notices': {
				alerts: Object.fromEntries(
					(options.alertSources ?? [])
						.flatMap((source) => source.alerts)
						.filter((alert) => alert.audiences.includes(audience))
						.map((alert) => [
							alert.id,
							carriedKeysOf(shapeOf(alert.variables)),
						]),
				),
				topics: Object.fromEntries(
					(options.topics ?? [])
						.filter((topic) => plan.topicCategories?.has(topic.id))
						.map((topic) => [
							topic.id,
							carriedKeysOf(shapeOf(topic.payload)),
						]),
				),
			},
			...(said && {
				'x-realtime': said['x-realtime'],
			}),
		}
	}
}
