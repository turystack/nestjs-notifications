import {
	BooleanSchema,
	type DateRange,
	DateRangeSchema,
	type List,
	ListSchema,
	PagePaginatedResponseSchema,
	PagePaginationSchema,
	QuerySchema,
	queryToList,
	type Search,
	SearchSchema,
} from '@turystack/query-dsl'
import { z } from 'zod'

import {
	NOTIFICATION_ALERT_LEVELS,
	NOTIFICATION_CHANNELS,
} from '@/notifications.constants.js'

/**
 * The wire shape of the notification routes, for the contract and the
 * controllers alike. Zod and query-dsl only: a contract and a browser
 * bundle load it without NestJS.
 */

const CREATED_AT = new Date('2026-01-01T12:00:00.000Z')

const topicSchema = z.string().meta({
	description: 'Topic that sent it',
	example: 'custody.stay_received',
})

const rowCategorySchema = z.string().meta({
	description: 'Preference category it belongs to',
	example: 'custody',
})

const categorySchema = z.string().min(1).max(64).meta({
	description: 'Preference category',
	example: 'custody',
})

const alertIdSchema = z.string().meta({
	description: 'Alert that computed it',
	example: 'billing.invoice_past_due',
})

/**
 * One of a closed list of ids as a named model of the document, or
 * `undefined` for an empty list — an app that shows none keeps the open
 * string.
 */
export function idEnumOf(
	id: string,
	description: string,
	values: readonly string[],
): z.ZodType<string> | undefined {
	const [first, ...others] = values

	return first === undefined
		? undefined
		: z
				.enum([
					first,
					...others,
				])
				.meta({
					description,
					example: first,
					id,
				})
}

/** What the schemas of one app name its topics, categories and alerts with. */
export type NotificationVocabularySchemas = {
	alertId?: z.ZodType<string> | undefined
	category?: z.ZodType<string> | undefined
	topic?: z.ZodType<string> | undefined
}

function notificationSchemaOf(vocabulary: NotificationVocabularySchemas) {
	return z
		.object({
			actor_user_id: z.string().nullable().meta({
				description: 'Person whose action caused it; null for none',
				example: null,
			}),
			audience: z.string().nullable().meta({
				description: 'App that shows it; null for every app',
				example: 'member',
			}),
			category: vocabulary.category ?? rowCategorySchema,
			created_at: z.date().meta({
				description: 'When it was sent',
				example: CREATED_AT,
			}),
			dismissed_at: z.date().nullable().meta({
				description: 'When it was dismissed',
				example: null,
			}),
			notification_id: z.string().meta({
				description: 'Notification id',
				example: 'ntf_00VdDB0dsU6VR8YL7XH7stf4',
			}),
			organization_id: z.string().nullable().meta({
				description: 'Organization it belongs to; null for none',
				example: 'org_00VdDB0dsU6VR8YL7XH7stf4',
			}),
			payload: z.record(z.string(), z.unknown()).meta({
				description: 'Values of the moment it was sent',
				example: {
					custody_stay_id: 'cst_00VdDB0dsU6VR8YL7XH7stf4',
					gear_name: 'Bike 12m',
				},
			}),
			read_at: z.date().nullable().meta({
				description: 'When it was read',
				example: null,
			}),
			topic: vocabulary.topic ?? topicSchema,
			workspace_id: z.string().nullable().meta({
				description: 'Workspace it belongs to',
				example: null,
			}),
		})
		.meta({
			id: 'Notification',
		})
}

export const NotificationSchema = notificationSchemaOf({})

export type NotificationResponse = z.infer<typeof NotificationSchema>

/** The filters the list and the counts share, as the handler reads them. */
export type NotificationFilterQuery = {
	archived_only: boolean | undefined
	category: List<string> | undefined
	/** Unresolved: a calendar day is still a day. */
	created_at: DateRange | undefined
	/** Only with an audience whose organization comes from the query. */
	organization_id?: string | undefined
	search: Search<'text'> | undefined
}

/** `GET notifications`' query, as the use-case reads it. */
export type NotificationListQuery = NotificationFilterQuery & {
	include_dismissed: boolean | undefined
	pagination: {
		limit: number
		mode: 'page'
		page: number
	}
	unread_only: boolean | undefined
}

// Built with this package's zod; query-dsl reads it as its own.
const organizationFilterSchema = z.string().min(1).max(64).optional().meta({
	description: 'Organization to filter by; rows of none included',
	example: 'org_00VdDB0dsU6VR8YL7XH7stf4',
}) as never

// `ListSchema` without an allow-list: an app that names no topics.
const openCategoryFilterSchema = z
	.string()
	.max(1024)
	.optional()
	.refine((value) => !value?.trim() || queryToList(value) !== undefined)
	.transform((value) => queryToList(value))
	.meta({
		description:
			'Comma-separated categories; prefix with ! to exclude, or send empty / present.',
		example: 'custody,billing',
	}) as never

function filterShapeOf(categories: readonly string[]) {
	const [first, ...others] = categories

	return {
		archived_only: BooleanSchema.meta({
			description: 'Only the dismissed notifications',
			example: false,
		}),
		category:
			first === undefined
				? openCategoryFilterSchema
				: ListSchema([
						first,
						...others,
					]),
		created_at: DateRangeSchema,
		search: SearchSchema({
			fields: [
				'text',
			],
		}),
	}
}

function listShapeOf(categories: readonly string[]) {
	return {
		...filterShapeOf(categories),
		include_dismissed: BooleanSchema.meta({
			description: 'Also the dismissed notifications',
			example: false,
		}),
		pagination: PagePaginationSchema({
			maxLimit: 50,
		}),
		unread_only: BooleanSchema.meta({
			description: 'Only the unread notifications',
			example: true,
		}),
	}
}

/**
 * The queries of the list and of the counts, `category` closed to the
 * categories given (none: any). Typed as this package's zod: the schemas
 * themselves are query-dsl's, whatever copy of zod it was built with.
 */
export function querySchemasOf(categories: readonly string[]) {
	const organization = {
		organization_id: organizationFilterSchema,
	}

	return {
		counts: QuerySchema(
			filterShapeOf(categories),
		) as unknown as z.ZodType<NotificationFilterQuery>,
		list: QuerySchema(
			listShapeOf(categories),
		) as unknown as z.ZodType<NotificationListQuery>,
		organizationCounts: QuerySchema({
			...filterShapeOf(categories),
			...organization,
		}) as unknown as z.ZodType<NotificationFilterQuery>,
		organizationList: QuerySchema({
			...listShapeOf(categories),
			...organization,
		}) as unknown as z.ZodType<NotificationListQuery>,
	}
}

const openQueries = querySchemasOf([])

/**
 * `?page=&limit=&unread_only=&include_dismissed=&archived_only=&category=&created_at=&search=`,
 * query-dsl's `QuerySchema`: page pagination (up to 50 a page), three
 * switches (`archived_only` wins over `include_dismissed`), a list of
 * categories, a date range and a search over the payload's texts.
 */
export const NotificationQuerySchema = openQueries.list

/**
 * {@link NotificationQuerySchema} plus `?organization_id=`: the list of an
 * audience whose organization comes from the query (a member's, who reads
 * several organizations' notifications).
 */
export const NotificationOrganizationQuerySchema = openQueries.organizationList

/**
 * `?archived_only=&category=&created_at=&search=` of
 * `GET notifications/counts`: the list's filters, read the same way.
 */
export const NotificationCountsQuerySchema = openQueries.counts

/**
 * {@link NotificationCountsQuerySchema} plus `?organization_id=`, for an
 * audience whose organization comes from the query.
 */
export const NotificationOrganizationCountsQuerySchema =
	openQueries.organizationCounts

/** `?organization_id=` of mark-all-read, as the handler reads it. */
export type NotificationScopeQuery = {
	organization_id: string | undefined
}

/**
 * `?organization_id=` of `POST notifications:mark-all-read`, for an audience
 * whose organization comes from the query. It takes no filter: it reads
 * every notification of the scope.
 */
export const NotificationScopeQuerySchema = QuerySchema({
	organization_id: organizationFilterSchema,
}) as unknown as z.ZodType<NotificationScopeQuery>

/** A page of notifications, query-dsl's page envelope. */
export type NotificationPageResponse = {
	data: NotificationResponse[]
	meta: {
		limit: number
		page: number
		total_items: number
		total_pages: number
	}
}

function notificationPageSchemaOf(item: z.ZodType) {
	return PagePaginatedResponseSchema(item as never).meta({
		id: 'NotificationPage',
	}) as unknown as z.ZodType<NotificationPageResponse>
}

/** `{ data, meta }`, query-dsl's `PagePaginatedResponseSchema` of {@link NotificationSchema}. */
export const NotificationPageSchema =
	notificationPageSchemaOf(NotificationSchema)

export const NotificationCountsSchema = z
	.object({
		total: z.number().int().nonnegative().meta({
			description: 'Notifications not dismissed, or only the dismissed',
			example: 4,
		}),
		unread: z.number().int().nonnegative().meta({
			description: 'Notifications not read',
			example: 2,
		}),
	})
	.meta({
		id: 'NotificationCounts',
	})

export type NotificationCountsResponse = z.infer<
	typeof NotificationCountsSchema
>

export const NotificationPathSchema = z.object({
	notification_id: z.string().min(1).meta({
		description: 'Notification id',
		example: 'ntf_00VdDB0dsU6VR8YL7XH7stf4',
	}),
})

const channelSchema = z.enum(NOTIFICATION_CHANNELS).meta({
	description: 'Channel it goes out on',
	example: 'push',
})

function preferenceSchemaOf(vocabulary: NotificationVocabularySchemas) {
	return z
		.object({
			category: vocabulary.category ?? categorySchema,
			channel: channelSchema,
			enabled: z.boolean().meta({
				description: 'Whether it goes out on the channel',
				example: true,
			}),
		})
		.meta({
			id: 'NotificationPreference',
		})
}

export const NotificationPreferenceSchema = preferenceSchemaOf({})

const alwaysTopicSchema = z.string().meta({
	description: 'Topic always sent, whatever the preferences',
	example: 'billing.invoice_overdue',
})

function preferenceAlwaysSchemaOf(vocabulary: NotificationVocabularySchemas) {
	return z
		.object({
			category: vocabulary.category ?? categorySchema,
			channels: z.array(channelSchema).meta({
				description: 'Channels it always goes out on',
				example: [
					'in_app',
					'email',
				],
			}),
			topic: vocabulary.topic ?? alwaysTopicSchema,
		})
		.meta({
			id: 'NotificationPreferenceAlways',
		})
}

export const NotificationPreferenceAlwaysSchema = preferenceAlwaysSchemaOf({})

function preferencesSchemaOf(
	always: typeof NotificationPreferenceAlwaysSchema,
	preference: typeof NotificationPreferenceSchema,
) {
	return z
		.object({
			always: z.array(always).meta({
				description: 'Topics always sent, without a switch',
			}),
			preferences: z.array(preference).meta({
				description: 'One switch per category and channel',
			}),
		})
		.meta({
			id: 'NotificationPreferences',
		})
}

export const NotificationPreferencesSchema = preferencesSchemaOf(
	NotificationPreferenceAlwaysSchema,
	NotificationPreferenceSchema,
)

export type NotificationPreferencesResponse = z.infer<
	typeof NotificationPreferencesSchema
>

function preferencesBodySchemaOf(vocabulary: NotificationVocabularySchemas) {
	return z.object({
		preferences: z
			.array(
				z.object({
					category: vocabulary.category ?? categorySchema,
					channel: channelSchema,
					enabled: z.boolean().meta({
						description: 'Turn the channel on or off',
						example: false,
					}),
				}),
			)
			.min(1)
			.max(100)
			.meta({
				description: 'Switches to change',
			}),
	})
}

export const NotificationPreferencesBodySchema = preferencesBodySchemaOf({})

export type NotificationPreferencesBody = z.infer<
	typeof NotificationPreferencesBodySchema
>

export const NotificationPushDeviceSchema = z
	.object({
		created_at: z.date().meta({
			description: 'When it was registered',
			example: CREATED_AT,
		}),
		invalidated_at: z.date().nullable().meta({
			description: 'When the provider refused its token',
			example: null,
		}),
		platform: z
			.enum([
				'apns',
				'fcm',
			])
			.meta({
				description: 'Push service that delivers to it',
				example: 'apns',
			}),
		push_device_id: z.string().meta({
			description: 'Push device id',
			example: 'npd_00VdDB0dsU6VR8YL7XH7stf4',
		}),
		revoked_at: z.date().nullable().meta({
			description: 'When it stopped receiving',
			example: null,
		}),
	})
	.meta({
		id: 'NotificationPushDevice',
	})

export type NotificationPushDeviceResponse = z.infer<
	typeof NotificationPushDeviceSchema
>

export const NotificationPushDeviceBodySchema = z.object({
	platform: z
		.enum([
			'apns',
			'fcm',
		])
		.meta({
			description: 'Push service that delivers to it',
			example: 'apns',
		}),
	token: z.string().trim().min(1).max(4096).meta({
		description: 'Token the push service gave the app',
		example: '00fc13adff785122b4ad28809a3420982341241421348097878e577c991de8f0',
	}),
})

export type NotificationPushDeviceBody = z.infer<
	typeof NotificationPushDeviceBodySchema
>

export const NotificationPushDevicePathSchema = z.object({
	push_device_id: z.string().min(1).meta({
		description: 'Push device id',
		example: 'npd_00VdDB0dsU6VR8YL7XH7stf4',
	}),
})

function alertSchemaOf(vocabulary: NotificationVocabularySchemas) {
	return z
		.object({
			action: z
				.object({
					kind: z.string().meta({
						description: 'What the app opens to resolve it',
						example: 'open',
					}),
					to: z.string().meta({
						description: 'Where it opens',
						example: '/billing/invoices/inv_00VdDB0dsU6VR8YL7XH7stf4',
					}),
				})
				.nullable()
				.meta({
					description: 'What resolves it; null when the alert names nothing',
				}),
			alert_id: z.string().meta({
				description: 'Stable id: the alert and its subject',
				example: 'billing.invoice_past_due:inv_00VdDB0dsU6VR8YL7XH7stf4',
			}),
			category: z.string().meta({
				description: 'Category it belongs to',
				example: 'billing',
			}),
			id: vocabulary.alertId ?? alertIdSchema,
			level: z.enum(NOTIFICATION_ALERT_LEVELS).meta({
				description: 'How urgent it is',
				example: 'critical',
			}),
			since: z.date().nullable().meta({
				description: 'Since when it is open; null when unknown',
				example: CREATED_AT,
			}),
			variables: z.record(z.string(), z.unknown()).meta({
				description: 'Values the app shows it with',
				example: {
					amount: 12900,
					invoice_number: 'A-0042',
				},
			}),
		})
		.meta({
			id: 'NotificationAlert',
		})
}

export const NotificationAlertSchema = alertSchemaOf({})

export type NotificationAlertResponse = z.infer<typeof NotificationAlertSchema>

/** `GET notification-alerts`' query, as the handler reads it. */
export type NotificationAlertListQuery = {
	pagination: {
		limit: number
		mode: 'page'
		page: number
	}
}

/**
 * `?page=&limit=`: the alerts are computed whole and few per scope, and
 * paged like every list.
 */
export const NotificationAlertQuerySchema = QuerySchema({
	pagination: PagePaginationSchema({
		maxLimit: 50,
	}),
}) as unknown as z.ZodType<NotificationAlertListQuery>

/** A page of alerts, query-dsl's page envelope. */
export type NotificationAlertPageResponse = {
	data: NotificationAlertResponse[]
	meta: {
		limit: number
		page: number
		total_items: number
		total_pages: number
	}
}

function alertPageSchemaOf(item: z.ZodType) {
	return PagePaginatedResponseSchema(item as never).meta({
		id: 'NotificationAlertPage',
	}) as unknown as z.ZodType<NotificationAlertPageResponse>
}

/** `{ data, meta }`, query-dsl's `PagePaginatedResponseSchema` of {@link NotificationAlertSchema}. */
export const NotificationAlertPageSchema = alertPageSchemaOf(
	NotificationAlertSchema,
)

/**
 * The schemas that name a topic, a category or an alert, with one app's own
 * lists in them. The rest of each model is the open one's.
 */
export function vocabularySchemasOf(vocabulary: NotificationVocabularySchemas) {
	const notification = notificationSchemaOf(vocabulary)

	return {
		alertPage: alertPageSchemaOf(alertSchemaOf(vocabulary)),
		notification,
		notificationPage: notificationPageSchemaOf(notification),
		preferences: preferencesSchemaOf(
			preferenceAlwaysSchemaOf(vocabulary),
			preferenceSchemaOf(vocabulary),
		),
		preferencesBody: preferencesBodySchemaOf(vocabulary),
	}
}
