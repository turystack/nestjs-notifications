export { EMAIL_HEADERS } from '@/notifications.constants.js'

export type {
	AnyEmailTemplate,
	EmailProperties,
	EmailRenderContext,
	EmailTemplate,
	EmailTemplateDefinition,
} from '@/email/email.define.js'
export { defineEmail } from '@/email/email.define.js'
export type {
	EmailBlockProps,
	EmailBrand,
	EmailBrandColors,
	EmailButtonProps,
	EmailLayoutCopy,
	EmailLayoutOptions,
	EmailLayoutProps,
	EmailTextProps,
} from '@/email/email.layout.js'
export {
	EMAIL_LAYOUT_KEYS,
	EmailButton,
	EmailCode,
	EmailHeading,
	EmailLayout,
	EmailStrong,
	EmailText,
	PRODUCTION_STAGE,
	translateLayout,
} from '@/email/email.layout.js'
export { EmailOutbox } from '@/email/email.outbox.js'
export type {
	EmailAddresses,
	EmailChannelOptions,
	EmailHeadersContributor,
	EmailHeadersInput,
	EmailMessage,
	EmailSendOptions,
	EmailTransportOptions,
	RenderedEmail,
	SesClientLike,
	SesTransportOptions,
	SmtpTransportOptions,
} from '@/email/email.types.js'
export type {
	CapturedEmail,
	CapturedEmailListener,
} from '@/email/transports/memory.transport.js'
export { SES_CLIENT_DEFAULTS } from '@/email/transports/ses.transport.js'
export type {
	EmailTransport,
	EmailTransportResult,
} from '@/email/transports/transport.interface.js'
