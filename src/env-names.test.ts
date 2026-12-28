import { describeEnvNamesInDocs } from '@turystack/nestjs-config/testing'

describeEnvNamesInDocs({
	notEnv: [
		// The DI tokens of the contributors and the stores, not environment
		// variables.
		'EMAIL_HEADERS',
		'WHATSAPP_METADATA',
		'NOTIFICATION_DELIVERY_STORE',
		'NOTIFICATION_INBOX_STORE',
		'NOTIFICATION_PREFERENCE_STORE',
		'NOTIFICATION_PUSH_DEVICE_STORE',
		'NOTIFICATION_PUSH_SENDER',
		'NOTIFICATION_REALTIME_PUBLISHER',
		// The layout's message keys and the stage without a banner: constants.
		'EMAIL_LAYOUT_KEYS',
		'PRODUCTION_STAGE',
		'SES_CLIENT_DEFAULTS',
		// The channels, the pinned Graph API version and the OTP's ceiling:
		// constants of the lib.
		'KAPSO_GRAPH_API_VERSION',
		'TEMPLATE_CHANNELS',
		'WHATSAPP_AUTHENTICATION_TIMEOUT_MILLISECONDS',
		'WHATSAPP_CODE_MAX_LENGTH',
		'WHATSAPP_GRAPH_API_VERSION',
		'WHATSAPP_LANGUAGE_PATTERN',
		// The ceiling of a deduplication key, from nestjs-events.
		'EVENT_IDENTIFIER_MAX_LENGTH',
		// Transport causes Node raises, in the WhatsApp retry table.
		'EAI_AGAIN',
		'ECONNREFUSED',
		'EHOSTUNREACH',
		'ENETUNREACH',
		'ENOTFOUND',
		'UND_ERR_CONNECT_TIMEOUT',
	],
	testFileUrl: import.meta.url,
})
