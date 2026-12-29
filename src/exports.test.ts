import { describe, expect, it } from 'vitest'

import * as architecture from '@/architecture.js'
import * as contract from '@/contract.js'
import * as email from '@/email.js'
import * as root from '@/index.js'
import * as postgresql from '@/postgresql.js'
import * as push from '@/push.js'
import * as realtime from '@/realtime.js'
import * as routes from '@/routes.js'
import * as testing from '@/testing.js'
import * as whatsapp from '@/whatsapp.js'

describe('public surface', () => {
	it('exports the topics, the service, the worker, the ports and the errors from the root', () => {
		expect(Object.keys(root).sort()).toEqual([
			'DELIVERY_CHANNELS',
			'NOTIFICATION_ALERT_LEVELS',
			'NOTIFICATION_ALERT_QUERY_RUNNER',
			'NOTIFICATION_CHANNELS',
			'NOTIFICATION_DELIVERY_STORE',
			'NOTIFICATION_INBOX_STORE',
			'NOTIFICATION_PREFERENCE_STORE',
			'NOTIFICATION_PUSH_DEVICE_STORE',
			'NOTIFICATION_PUSH_SENDER',
			'NOTIFICATION_REALTIME_PUBLISHER',
			'NotificationAlertInvalidError',
			'NotificationAlertService',
			'NotificationDeliveryBusyError',
			'NotificationHandler',
			'NotificationI18nMissingError',
			'NotificationInboxService',
			'NotificationLocaleRequiredError',
			'NotificationNotFoundError',
			'NotificationPayloadInvalidError',
			'NotificationPreferenceInvalidError',
			'NotificationPreferenceService',
			'NotificationPropertiesInvalidError',
			'NotificationPublisherMissingError',
			'NotificationPushDeviceNotFoundError',
			'NotificationPushDeviceService',
			'NotificationRealtimeChannelInvalidError',
			'NotificationRecipientInvalidError',
			'NotificationRecipientRequiredError',
			'NotificationRecipientsInvalidError',
			'NotificationRecipientsUnavailableError',
			'NotificationRenderError',
			'NotificationRequested',
			'NotificationService',
			'NotificationTemplateUnknownError',
			'NotificationTopicUnknownError',
			'NotificationTransportError',
			'NotificationsModule',
			'NotificationsSenderModule',
			'REALTIME_CHANNEL_MAX_SEGMENTS',
			'REALTIME_SEGMENT_MAX_LENGTH',
			'RealtimeService',
			'TEMPLATE_CHANNELS',
			'USER_REALTIME_NAMESPACE',
			'assertTopicCategories',
			'assertTopicPermissions',
			'decodeRealtimeSegment',
			'defineNotificationAlert',
			'defineNotificationAlertSource',
			'defineNotificationRecipients',
			'defineTopic',
			'deliveryKey',
			'effectivePreferences',
			'enabledChannels',
			'encodeRealtimeSegment',
			'inboxKey',
			'isRealtimeChannel',
			'isRealtimeOnlyTopic',
			'joinNotificationDomains',
			'notificationPreferenceAlways',
			'notificationPreferenceCatalog',
			'notificationsEnvironmentSchema',
			'overridePreferences',
			'pushOptionsOf',
			'realtimeChannel',
			'realtimeNamespaceOf',
			'realtimeOptionsOf',
			'userRealtimeChannel',
		])
	})

	it('exports the e-mail channel from /email', () => {
		expect(Object.keys(email).sort()).toEqual([
			'EMAIL_HEADERS',
			'EMAIL_LAYOUT_KEYS',
			'EmailButton',
			'EmailCode',
			'EmailHeading',
			'EmailLayout',
			'EmailOutbox',
			'EmailStrong',
			'EmailText',
			'PRODUCTION_STAGE',
			'SES_CLIENT_DEFAULTS',
			'defineEmail',
			'translateLayout',
		])
	})

	it('exports the WhatsApp channel from /whatsapp', () => {
		expect(Object.keys(whatsapp).sort()).toEqual([
			'EmulatorWhatsAppMailbox',
			'KAPSO_GRAPH_API_VERSION',
			'KapsoWhatsAppTransport',
			'MetaCloudApiError',
			'MetaWhatsAppTransport',
			'WHATSAPP_AUTHENTICATION_TIMEOUT_MILLISECONDS',
			'WHATSAPP_CODE_MAX_LENGTH',
			'WHATSAPP_EMULATOR_DOMAIN',
			'WHATSAPP_EMULATOR_HEADER',
			'WHATSAPP_EMULATOR_SENDER',
			'WHATSAPP_GRAPH_API_VERSION',
			'WHATSAPP_HTTP_CLIENT',
			'WHATSAPP_HTTP_CLIENT_OPTIONS',
			'WHATSAPP_KAPSO_HTTP_CLIENT',
			'WHATSAPP_KAPSO_HTTP_CLIENT_OPTIONS',
			'WHATSAPP_LANGUAGE_PATTERN',
			'WHATSAPP_METADATA',
			'WhatsAppOutbox',
			'defineWhatsApp',
			'defineWhatsAppAuthentication',
			'isEmulatorEndpoint',
			'pickWhatsAppLanguage',
			'resolveWhatsAppEmulator',
			'toEmulatorMailboxInput',
			'toMetaTemplateMessage',
			'toWhatsAppLanguage',
			'toWhatsAppNumber',
			'whatsAppEmulatorAddress',
		])
	})

	it('exports the local outboxes and stores of every channel from /testing', () => {
		expect(Object.keys(testing).sort()).toEqual([
			'MemoryEmailTransport',
			'MemoryNotificationDeliveryStore',
			'MemoryNotificationInboxStore',
			'MemoryNotificationPreferenceStore',
			'MemoryNotificationPushDeviceStore',
			'MemoryNotificationPushSender',
			'MemoryNotificationRealtimePublisher',
			'MemoryNotificationRecipients',
			'MemoryWhatsAppTransport',
			'createNotificationsTestingModule',
			'keyTranslator',
		])
	})

	it('exports the architecture description from /architecture, apart from the root', () => {
		expect(Object.keys(architecture).sort()).toEqual([
			'NOTIFICATIONS_ARCHITECTURE_SOURCE',
			'architectureLocales',
			'describeArchitecture',
			'describeNotificationsArchitecture',
			'resetNotificationsArchitecture',
		])
	})

	it('exports the APNs and FCM senders from /push', () => {
		expect(Object.keys(push).sort()).toEqual([
			'APNS_ORIGINS',
			'APNS_TOKEN_LIFETIME_MILLISECONDS',
			'ApnsPushSender',
			'FCM_MESSAGING_SCOPE',
			'FcmPushSender',
			'GOOGLE_OAUTH_TOKEN_URL',
			'MemoryNotificationPushSender',
			'PlatformPushSender',
			'PushProviderError',
			'createPushSender',
			'parseFcmServiceAccount',
		])
	})

	it('exports the AppSync Events publisher and authorizer from /realtime', () => {
		expect(Object.keys(realtime).sort()).toEqual([
			'AppSyncRealtimePublisher',
			'MemoryNotificationRealtimePublisher',
			'REALTIME_CHANNEL_MAX_SEGMENTS',
			'REALTIME_SEGMENT_MAX_LENGTH',
			'RealtimePublishError',
			'RealtimeService',
			'USER_REALTIME_NAMESPACE',
			'createRealtimeAuthorizer',
			'createRealtimeAuthorizerHandler',
			'createRealtimePublisher',
			'decodeRealtimeSegment',
			'encodeRealtimeSegment',
			'isRealtimeChannel',
			'realtimeChannel',
			'realtimeNamespaceOf',
			'regionOfEndpoint',
			'userRealtimeChannel',
		])
	})

	it('exports the tables and stores from /postgresql', () => {
		expect(Object.keys(postgresql).sort()).toEqual([
			'NOTIFICATION_DELIVERY_TABLE',
			'NOTIFICATION_ID_PREFIXES',
			'NOTIFICATION_PREFERENCE_TABLE',
			'NOTIFICATION_PUSH_DEVICE_TABLE',
			'NOTIFICATION_TABLE',
			'NotificationsPostgresqlModule',
			'PostgresqlNotificationAlertQueryRunner',
			'PostgresqlNotificationDeliveryStore',
			'PostgresqlNotificationInboxStore',
			'PostgresqlNotificationPreferenceStore',
			'PostgresqlNotificationPushDeviceStore',
			'notificationPostgresqlProviders',
			'notificationTables',
		])
	})

	it('exports the route contracts and schemas from /contract', () => {
		expect(Object.keys(contract).sort()).toEqual([
			'NOTIFICATION_ROUTES',
			'NotificationAlertPageSchema',
			'NotificationAlertQuerySchema',
			'NotificationAlertSchema',
			'NotificationCountsQuerySchema',
			'NotificationCountsSchema',
			'NotificationOrganizationCountsQuerySchema',
			'NotificationOrganizationQuerySchema',
			'NotificationPageSchema',
			'NotificationPathSchema',
			'NotificationPreferenceAlwaysSchema',
			'NotificationPreferenceSchema',
			'NotificationPreferencesBodySchema',
			'NotificationPreferencesSchema',
			'NotificationPushDeviceBodySchema',
			'NotificationPushDevicePathSchema',
			'NotificationPushDeviceSchema',
			'NotificationQuerySchema',
			'NotificationSchema',
			'NotificationScopeQuerySchema',
			'defineNotifications',
			'joinNotificationDomains',
			'notificationDocument',
			'notificationInboxOf',
			'notificationOrganizationOf',
			'notificationRoutes',
			'planNotificationRoutes',
		])
	})

	it('exports the controllers from /routes', () => {
		expect(Object.keys(routes).sort()).toEqual([
			'NotificationRoutesModule',
			'createNotificationAudienceController',
			'notificationResponseOf',
			'pushDeviceResponseOf',
		])
	})

	it('shares the tokens across installed copies', () => {
		expect(email.EMAIL_HEADERS).toBe(
			Symbol.for('@turystack/nestjs-notifications/EMAIL_HEADERS'),
		)
		expect(whatsapp.WHATSAPP_METADATA).toBe(
			Symbol.for('@turystack/nestjs-notifications/WHATSAPP_METADATA'),
		)
		expect(root.NOTIFICATION_INBOX_STORE).toBe(
			Symbol.for('@turystack/nestjs-notifications/NOTIFICATION_INBOX_STORE'),
		)
		expect(root.NOTIFICATION_PUSH_SENDER).toBe(
			Symbol.for('@turystack/nestjs-notifications/NOTIFICATION_PUSH_SENDER'),
		)
	})

	it('publishes one event for every notification', () => {
		expect(root.NotificationRequested.name).toBe(
			'turystack.notification.requested',
		)
		expect(root.NOTIFICATION_CHANNELS).toEqual([
			'in_app',
			'email',
			'whatsapp',
			'push',
		])
		expect(root.DELIVERY_CHANNELS).toEqual([
			'email',
			'whatsapp',
			'push',
		])
	})
})
