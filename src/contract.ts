/**
 * `@turystack/nestjs-notifications/contract` — what a project's
 * `contract.ts` needs, without loading `NotificationsModule` or its
 * controllers: the notification routes in the contract's format and their
 * wire schemas.
 */
export { notificationRoutes } from '@/contract/notification.contract.js'
export {
	defineNotifications,
	type NotificationAudienceDefinition,
	type NotificationAudienceLike,
	type NotificationFeature,
	type NotificationInbox,
	type Notifications,
	notificationInboxOf,
} from '@/contract/notification.define.js'
export {
	type NotificationDocumentOptions,
	type NotificationRealtimeEventDefinition,
	notificationDocument,
} from '@/contract/notification.document.js'
export type { NotificationExample } from '@/contract/notification.examples.js'
export {
	NOTIFICATION_ROUTES,
	type NotificationAudiencePlan,
	type NotificationAudienceRoutesOptions,
	type NotificationOperationId,
	type NotificationOrganizationSource,
	type NotificationRoutePermissions,
	type NotificationRoutesOptions,
	notificationOrganizationOf,
	planNotificationRoutes,
} from '@/contract/notification.routes.js'
export {
	type NotificationAlertListQuery,
	type NotificationAlertPageResponse,
	NotificationAlertPageSchema,
	NotificationAlertQuerySchema,
	type NotificationAlertResponse,
	NotificationAlertSchema,
	NotificationCountsQuerySchema,
	type NotificationCountsResponse,
	NotificationCountsSchema,
	type NotificationFilterQuery,
	type NotificationListQuery,
	NotificationOrganizationCountsQuerySchema,
	NotificationOrganizationQuerySchema,
	type NotificationPageResponse,
	NotificationPageSchema,
	NotificationPathSchema,
	NotificationPreferenceAlwaysSchema,
	NotificationPreferenceSchema,
	type NotificationPreferencesBody,
	NotificationPreferencesBodySchema,
	type NotificationPreferencesResponse,
	NotificationPreferencesSchema,
	type NotificationPushDeviceBody,
	NotificationPushDeviceBodySchema,
	NotificationPushDevicePathSchema,
	type NotificationPushDeviceResponse,
	NotificationPushDeviceSchema,
	NotificationQuerySchema,
	type NotificationResponse,
	NotificationSchema,
	type NotificationScopeQuery,
	NotificationScopeQuerySchema,
} from '@/contract/notification.schemas.js'
export {
	joinNotificationDomains,
	type NotificationDomain,
} from '@/topic/notification-domains.js'
