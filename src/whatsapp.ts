export { WHATSAPP_METADATA } from '@/notifications.constants.js'

export {
	KAPSO_GRAPH_API_VERSION,
	KapsoWhatsAppTransport,
	WHATSAPP_KAPSO_HTTP_CLIENT,
	WHATSAPP_KAPSO_HTTP_CLIENT_OPTIONS,
} from '@/whatsapp/transports/kapso.transport.js'
export type {
	CapturedWhatsApp,
	CapturedWhatsAppListener,
} from '@/whatsapp/transports/memory.transport.js'
export {
	MetaCloudApiError,
	MetaWhatsAppTransport,
	toMetaTemplateMessage,
	WHATSAPP_HTTP_CLIENT,
	WHATSAPP_HTTP_CLIENT_OPTIONS,
} from '@/whatsapp/transports/meta.transport.js'
export type {
	WhatsAppTransport,
	WhatsAppTransportResult,
} from '@/whatsapp/transports/transport.interface.js'
export type {
	AnyWhatsAppTemplate,
	WhatsAppAuthenticationDefinition,
	WhatsAppButtonParameter,
	WhatsAppComponent,
	WhatsAppProperties,
	WhatsAppRenderContext,
	WhatsAppTemplate,
	WhatsAppTemplateDefinition,
	WhatsAppTextParameter,
} from '@/whatsapp/whatsapp.define.js'
export {
	defineWhatsApp,
	defineWhatsAppAuthentication,
	toWhatsAppLanguage,
	WHATSAPP_AUTHENTICATION_TIMEOUT_MILLISECONDS,
	WHATSAPP_CODE_MAX_LENGTH,
} from '@/whatsapp/whatsapp.define.js'
export {
	EmulatorWhatsAppMailbox,
	isEmulatorEndpoint,
	resolveWhatsAppEmulator,
	toEmulatorMailboxInput,
	WHATSAPP_EMULATOR_DOMAIN,
	WHATSAPP_EMULATOR_HEADER,
	WHATSAPP_EMULATOR_SENDER,
	whatsAppEmulatorAddress,
} from '@/whatsapp/whatsapp.emulator-mailbox.js'
export { WhatsAppOutbox } from '@/whatsapp/whatsapp.outbox.js'
export { toWhatsAppNumber } from '@/whatsapp/whatsapp.phone.js'
export type {
	WhatsAppTemplateEnvironment,
	WhatsAppTemplateSettings,
} from '@/whatsapp/whatsapp.settings.js'
export {
	pickWhatsAppLanguage,
	WHATSAPP_LANGUAGE_PATTERN,
} from '@/whatsapp/whatsapp.settings.js'
export type {
	KapsoWhatsAppOptions,
	MetaWhatsAppOptions,
	RenderedWhatsApp,
	WhatsAppChannelOptions,
	WhatsAppDelivery,
	WhatsAppDeliveryPolicy,
	WhatsAppMessage,
	WhatsAppMetadataContributor,
	WhatsAppMetadataInput,
	WhatsAppSendOptions,
} from '@/whatsapp/whatsapp.types.js'
export { WHATSAPP_GRAPH_API_VERSION } from '@/whatsapp/whatsapp.types.js'
