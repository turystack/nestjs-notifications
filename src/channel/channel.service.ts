import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common'
import { isAppError, markLogged } from '@turystack/exceptions'
import { EVENT_IDENTIFIER_MAX_LENGTH } from '@turystack/nestjs-events'
import type { I18nTranslator } from '@turystack/nestjs-i18n'
import type { z } from 'zod'

import {
	NOTIFICATIONS_RUNTIME,
	TEMPLATE_CHANNELS,
	type TemplateChannel,
} from '@/notifications.constants.js'
import {
	NotificationI18nMissingError,
	NotificationLocaleRequiredError,
	NotificationPropertiesInvalidError,
	NotificationRecipientInvalidError,
	NotificationRecipientRequiredError,
	NotificationRenderError,
	NotificationTemplateUnknownError,
	NotificationTransportError,
} from '@/notifications.errors.js'
import type { NotificationsRuntime } from '@/notifications.runtime.js'
import type {
	AnyNotificationTemplate,
	ChannelSent,
} from '@/notifications.types.js'

import type {
	ChannelRequest,
	EmailRequest,
	WhatsAppRequest,
} from '@/channel/channel.request.js'
import {
	checkedHeaders,
	recipientDomains,
	toAddressList,
} from '@/email/email.address.js'
import type { AnyEmailTemplate, EmailTemplate } from '@/email/email.define.js'
import { errorName, renderTemplate } from '@/email/email.render.js'
import type {
	EmailMessage,
	EmailSendOptions,
	RenderedEmail,
} from '@/email/email.types.js'
import { transportErrorCode } from '@/email/transports/transport.interface.js'
import type {
	AnyWhatsAppTemplate,
	WhatsAppTemplate,
} from '@/whatsapp/whatsapp.define.js'
import { toWhatsAppNumber } from '@/whatsapp/whatsapp.phone.js'
import { renderWhatsAppTemplate } from '@/whatsapp/whatsapp.render.js'
import type {
	RenderedWhatsApp,
	WhatsAppMessage,
	WhatsAppSendOptions,
} from '@/whatsapp/whatsapp.types.js'

/** An e-mail template of any output — `send` checks the input properties, `I`. */
// biome-ignore lint/suspicious/noExplicitAny: what the template reads is its concern
type Email<I> = EmailTemplate<any, I>

/** A WhatsApp template of any output — `send` checks the input properties, `I`. */
// biome-ignore lint/suspicious/noExplicitAny: what the template reads is its concern
type WhatsApp<I> = WhatsAppTemplate<any, I>

/** The options of either channel, as the implementation reads them. */
type AnySendOptions = EmailSendOptions | WhatsAppSendOptions

/** A plain object — what the event's `properties` record accepts. */
const isRecord = (value: unknown): value is Record<string, unknown> => {
	if (typeof value !== 'object' || value === null) {
		return false
	}

	const prototype = Object.getPrototypeOf(value)

	return prototype === Object.prototype || prototype === null
}

/** A path segment safe to log: an identifier or an index, else `*`. */
const safeSegment = (segment: PropertyKey): string => {
	if (typeof segment === 'number') {
		return String(segment)
	}

	if (typeof segment !== 'string') {
		return '*'
	}

	const identifier = /^[A-Za-z_$][\w$]{0,63}$/.test(segment)

	return identifier ? String(segment) : '*'
}

/**
 * Who a request goes to, for a log line: `to`, and `cc` / `bcc` when the
 * e-mail has them. Contact data, logged as given (the redact of
 * `nestjs-logger` masks secrets, never an address or a number).
 */
function recipientsOf(request: {
	bcc?: unknown
	cc?: unknown
	to?: unknown
}): Record<string, unknown> {
	const hasCc = Array.isArray(request.cc) && request.cc.length > 0
	const hasBcc = Array.isArray(request.bcc) && request.bcc.length > 0

	return {
		...(request.to !== undefined && {
			to: request.to,
		}),
		...(hasCc && {
			cc: request.cc,
		}),
		...(hasBcc && {
			bcc: request.bcc,
		}),
	}
}

/** The static `code` and string `cause` of a lib error; `unexpected` otherwise. */
function codeOf(error: unknown): {
	cause?: string
	code: string
} {
	const code = (
		error as {
			constructor?: {
				code?: unknown
			}
		}
	)?.constructor?.code
	const cause = (
		error as {
			cause?: unknown
		}
	)?.cause

	if (typeof code !== 'string') {
		return {
			code: 'unexpected',
		}
	}

	return {
		code,
		...(typeof cause === 'string' && {
			cause,
		}),
	}
}

/** The channel a template or a request names; `email` for a legacy one without. */
function channelOf(value: unknown): TemplateChannel {
	const channel = (
		value as
			| {
					channel?: unknown
			  }
			| undefined
	)?.channel

	return channel === 'whatsapp' ? 'whatsapp' : 'email'
}

/**
 * Renders and sends one e-mail or WhatsApp message of a registered
 * template — the channel deliverer behind the notification worker, which
 * calls `send` for each e-mail and WhatsApp delivery. Not part of the
 * public API: an app notifies through `NotificationService.send`.
 *
 * - `send` validates, builds the message (with the channel's contributor)
 *   and delivers it inline.
 * - `render` returns the message without sending — previews and tests.
 * - `deliver` renders and sends an already built request.
 *
 * `locale` is required everywhere: the lib never resolves a user's locale.
 */
@Injectable()
export class ChannelService implements OnApplicationShutdown {
	/** Failures already logged `message failed` — logged once on their way up. */
	private readonly _loggedFailures = new WeakSet<object>()

	constructor(
		@Inject(NOTIFICATIONS_RUNTIME)
		private readonly _runtime: NotificationsRuntime,
	) {}

	/**
	 * Validates, builds and delivers inline, returning once the transport
	 * accepted the message — no dedup: the worker claims the delivery first.
	 *
	 * @throws {NotificationTemplateUnknownError | NotificationLocaleRequiredError |
	 * NotificationRecipientRequiredError | NotificationRecipientInvalidError |
	 * NotificationPropertiesInvalidError | NotificationRenderError |
	 * NotificationTransportError | NotificationI18nMissingError}
	 */
	async send<I>(
		template: Email<I>,
		properties: I,
		options: EmailSendOptions,
	): Promise<ChannelSent>
	async send<I>(
		template: WhatsApp<I>,
		properties: I,
		options: WhatsAppSendOptions,
	): Promise<ChannelSent>
	async send(
		template: AnyNotificationTemplate,
		properties: unknown,
		options: AnySendOptions,
	): Promise<ChannelSent> {
		return this.deliver(this._request(template, properties, options))
	}

	/**
	 * An e-mail's subject, HTML and text, or a WhatsApp message's name,
	 * language and components, in a locale, without sending.
	 *
	 * @throws {NotificationTemplateUnknownError | NotificationLocaleRequiredError |
	 * NotificationPropertiesInvalidError | NotificationRenderError |
	 * NotificationI18nMissingError}
	 */
	async render<I>(
		template: Email<I>,
		properties: I,
		locale: string,
	): Promise<RenderedEmail>
	async render<I>(
		template: WhatsApp<I>,
		properties: I,
		locale: string,
	): Promise<RenderedWhatsApp>
	async render(
		template: AnyNotificationTemplate,
		properties: unknown,
		locale: string,
	): Promise<RenderedEmail | RenderedWhatsApp> {
		const channel = channelOf(template)
		const registered = this._registered(channel, template.id)

		this._assertLocale(channel, template.id, locale)

		const parsed = this._properties(registered, properties)

		if (registered.channel === 'whatsapp') {
			return this._renderWhatsApp(registered, parsed, locale)
		}

		return this._renderEmail(registered, parsed, locale)
	}

	/**
	 * Delivers a built request: finds the template by channel and id,
	 * validates the properties, renders and sends. A failure is logged and
	 * thrown, so the worker records it and the queue retries it.
	 */
	async deliver(request: ChannelRequest): Promise<ChannelSent> {
		const channel = channelOf(request)

		try {
			const knownChannel = TEMPLATE_CHANNELS.includes(
				request.channel as TemplateChannel,
			)

			if (!knownChannel) {
				throw new NotificationTemplateUnknownError(channel, request.template)
			}

			if (channel === 'whatsapp') {
				return await this._deliverWhatsApp(request as WhatsAppRequest)
			}

			return await this._deliverEmail(request as EmailRequest)
		} catch (error) {
			throw this._failed(error, {
				channel,
				locale: request.locale,
				template: request.template,
				...recipientsOf(request),
			})
		}
	}

	/** Closes the transports the module built; a `custom` one is the app's. */
	async onApplicationShutdown(): Promise<void> {
		await this._runtime.closeTransports?.()
	}

	/**
	 * Validates a call and builds the request, with the channel's
	 * contributor (`EMAIL_HEADERS`, `WHATSAPP_METADATA`).
	 */
	private _request(
		template: AnyNotificationTemplate,
		properties: unknown,
		options: AnySendOptions,
	): ChannelRequest {
		const channel = channelOf(template)
		const registered = this._registered(channel, template.id)

		this._assertLocale(channel, registered.id, options.locale)

		if (registered.channel === 'whatsapp') {
			return this._whatsAppRequest(
				registered,
				properties,
				options as WhatsAppSendOptions,
			)
		}

		return this._emailRequest(
			registered,
			properties,
			options as EmailSendOptions,
		)
	}

	private _emailRequest(
		template: AnyEmailTemplate,
		properties: unknown,
		options: EmailSendOptions,
	): EmailRequest {
		const to = toAddressList(options.to)

		if (to.length === 0) {
			throw new NotificationRecipientRequiredError('email', template.id)
		}

		this._properties(template, properties)

		const cc = toAddressList(options.cc)
		const bcc = toAddressList(options.bcc)
		const replyTo = toAddressList(options.replyTo)
		const contributor = this._runtime.email.headers?.()
		// The contributor's headers first: the call's win on a shared name.
		const headers = checkedHeaders({
			...contributor?.({
				bcc,
				cc,
				locale: options.locale,
				properties: properties as Record<string, unknown>,
				template: template.id,
				to,
			}),
			...options.headers,
		})

		return {
			...(bcc.length > 0 && {
				bcc,
			}),
			...(cc.length > 0 && {
				cc,
			}),
			channel: 'email',
			...(options.from && {
				from: options.from,
			}),
			...(Object.keys(headers).length > 0 && {
				headers,
			}),
			identifier: this._identifier('email', template.id, options.identifier),
			locale: options.locale,
			// The original properties travel, not the parsed ones: the worker
			// parses the same schema, so a transform runs exactly once.
			properties: properties as Record<string, unknown>,
			...(replyTo.length > 0 && {
				reply_to: replyTo,
			}),
			template: template.id,
			to,
		}
	}

	private _whatsAppRequest(
		template: AnyWhatsAppTemplate,
		properties: unknown,
		options: WhatsAppSendOptions,
	): WhatsAppRequest {
		const to = this._whatsAppNumber(template.id, options.to)

		this._properties(template, properties)

		const contributor = this._runtime.whatsapp.metadata?.()
		// The contributor's values now, with the recipient known, then what was
		// gathered on `send` — the caller's context wins on a shared key, as the
		// call's headers do for an e-mail.
		const metadata = this._checkedMetadata(template.id, {
			...contributor?.({
				locale: options.locale,
				properties: properties as Record<string, unknown>,
				template: template.id,
				to,
			}),
			...options.metadata,
		})

		return {
			channel: 'whatsapp',
			identifier: this._identifier('whatsapp', template.id, options.identifier),
			locale: options.locale,
			...(Object.keys(metadata).length > 0 && {
				metadata,
			}),
			properties: properties as Record<string, unknown>,
			template: template.id,
			to,
		}
	}

	/** The recipient's digits; an error when there is none or it is no number. */
	private _whatsAppNumber(template: string, to: unknown): string {
		const empty = typeof to !== 'string' || to.trim() === ''

		if (empty) {
			throw new NotificationRecipientRequiredError('whatsapp', template)
		}

		const number = toWhatsAppNumber(to)

		if (number === undefined) {
			throw new NotificationRecipientInvalidError('whatsapp', template, to)
		}

		return number
	}

	/** The contributor's metadata: strings only, or the call fails naming the key. */
	private _checkedMetadata(
		template: string,
		metadata: Readonly<Record<string, string>> | undefined,
	): Readonly<Record<string, string>> {
		const entries = Object.entries(metadata ?? {})

		for (const [key, value] of entries) {
			if (typeof value !== 'string') {
				throw new NotificationPropertiesInvalidError('whatsapp', template, [
					`metadata.${safeSegment(key)}`,
				])
			}
		}

		return Object.fromEntries(entries)
	}

	private async _deliverEmail(request: EmailRequest): Promise<ChannelSent> {
		const template = this._registered('email', request.template)

		this._assertLocale('email', template.id, request.locale)

		const to = toAddressList(request.to)

		if (to.length === 0) {
			throw new NotificationRecipientRequiredError('email', template.id)
		}

		const rendered = await this._renderEmail(
			template,
			this._properties(template, request.properties),
			request.locale,
		)
		const { email } = this._runtime
		const message: EmailMessage = {
			bcc: toAddressList(request.bcc),
			cc: toAddressList(request.cc),
			from: request.from ?? email.from,
			headers: checkedHeaders(request.headers),
			html: rendered.html,
			locale: rendered.locale,
			replyTo: request.reply_to
				? toAddressList(request.reply_to)
				: email.replyTo,
			subject: rendered.subject,
			template: template.id,
			text: rendered.text,
			to,
		}
		const { transport } = email
		let messageId: string | undefined

		try {
			;({ messageId } = await transport.send(message))
		} catch (error) {
			throw new NotificationTransportError(
				'email',
				template.id,
				transport.name,
				transportErrorCode(error),
			)
		}

		this._runtime.printDelivered?.({
			bcc: message.bcc,
			cc: message.cc,
			channel: 'email',
			locale: request.locale,
			...(messageId !== undefined && {
				messageId,
			}),
			properties: request.properties,
			template: template.id,
			to: message.to,
		})
		this._runtime.logger.info('message sent', {
			channel: 'email',
			domains: recipientDomains(message.to, message.cc, message.bcc),
			locale: message.locale,
			message_id: messageId,
			recipients: message.to.length + message.cc.length + message.bcc.length,
			template: template.id,
			transport: transport.name,
			...recipientsOf(message),
		})

		return {
			channel: 'email',
			locale: message.locale,
			...(messageId !== undefined && {
				messageId,
			}),
			template: template.id,
		}
	}

	private async _deliverWhatsApp(
		request: WhatsAppRequest,
	): Promise<ChannelSent> {
		const template = this._registered('whatsapp', request.template)

		this._assertLocale('whatsapp', template.id, request.locale)

		const to = this._whatsAppNumber(template.id, request.to)
		const rendered = this._renderWhatsApp(
			template,
			this._properties(template, request.properties),
			request.locale,
		)
		const message: WhatsAppMessage = {
			components: rendered.components,
			language: rendered.language,
			locale: rendered.locale,
			metadata: this._checkedMetadata(template.id, request.metadata),
			name: rendered.name,
			template: template.id,
			to,
		}
		const { transport } = this._runtime.whatsapp
		let messageId: string | undefined

		try {
			;({ messageId } = await transport.send(message, template.delivery))
		} catch (error) {
			throw new NotificationTransportError(
				'whatsapp',
				template.id,
				transport.name,
				transportErrorCode(error),
			)
		}

		this._runtime.printDelivered?.({
			channel: 'whatsapp',
			locale: request.locale,
			...(messageId !== undefined && {
				messageId,
			}),
			properties: request.properties,
			template: template.id,
			to: [
				`+${to}`,
			],
		})
		this._runtime.logger.info('message sent', {
			channel: 'whatsapp',
			language: message.language,
			locale: message.locale,
			message_id: messageId,
			recipients: 1,
			template: template.id,
			to,
			transport: transport.name,
		})

		return {
			channel: 'whatsapp',
			locale: message.locale,
			...(messageId !== undefined && {
				messageId,
			}),
			template: template.id,
		}
	}

	/** The delivery's key as given: a non-blank string within the event ceiling. */
	private _identifier(
		channel: TemplateChannel,
		template: string,
		identifier: unknown,
	): string {
		const usable =
			typeof identifier === 'string' &&
			identifier.trim() !== '' &&
			identifier.length <= EVENT_IDENTIFIER_MAX_LENGTH

		if (!usable) {
			throw new NotificationPropertiesInvalidError(channel, template, [
				'identifier',
			])
		}

		return identifier as string
	}

	private _registered(channel: 'email', id: string): AnyEmailTemplate
	private _registered(channel: 'whatsapp', id: string): AnyWhatsAppTemplate
	private _registered(
		channel: TemplateChannel,
		id: string,
	): AnyNotificationTemplate
	private _registered(
		channel: TemplateChannel,
		id: string,
	): AnyNotificationTemplate {
		const template = this._runtime.templates.get(channel, id)

		if (!template) {
			throw new NotificationTemplateUnknownError(channel, id)
		}

		return template
	}

	private _assertLocale(
		channel: TemplateChannel,
		template: string,
		locale: unknown,
	): void {
		if (typeof locale !== 'string') {
			throw new NotificationLocaleRequiredError(channel, template)
		}

		const trimmedLocale = locale.trim()

		if (trimmedLocale === '') {
			throw new NotificationLocaleRequiredError(channel, template)
		}
	}

	/** The properties as the template reads them: parsed by its schema, when set. */
	private _properties(
		template: AnyNotificationTemplate,
		properties: unknown,
	): unknown {
		const propertiesIsRecord = isRecord(properties)

		if (!propertiesIsRecord) {
			throw new NotificationPropertiesInvalidError(
				template.channel,
				template.id,
				[
					'(root)',
				],
			)
		}

		if (!template.properties) {
			return properties
		}

		return this._parse(
			template.channel,
			template.id,
			template.properties,
			properties,
		)
	}

	/**
	 * A value parsed by a schema; a failure names the failing paths, never
	 * the values.
	 */
	private _parse(
		channel: TemplateChannel,
		id: string,
		schema: z.ZodType,
		value: unknown,
	): unknown {
		let result: ReturnType<typeof schema.safeParse>

		try {
			result = schema.safeParse(value)
		} catch (error) {
			// A refine or transform that throws escapes safeParse; its message may
			// quote a property — a secret, for a sign-in code — so only its name
			// survives.
			throw new NotificationPropertiesInvalidError(
				channel,
				id,
				[],
				errorName(error),
			)
		}

		if (!result.success) {
			throw new NotificationPropertiesInvalidError(
				channel,
				id,
				result.error.issues.map((issue) =>
					issue.path.length > 0
						? issue.path.map(safeSegment).join('.')
						: '(root)',
				),
			)
		}

		return result.data
	}

	/**
	 * Logs a failure once — `message failed`, with the fixed code and cause of
	 * the lib's own errors, or `unexpected` and the error itself (name,
	 * message, stack) for any other — and flags it logged, so the exception
	 * filter of `nestjs-server` does not log it again. Returns it to throw.
	 */
	private _failed(error: unknown, fields: Record<string, unknown>): unknown {
		const isObject = typeof error === 'object' && error !== null
		const alreadyLogged = isObject && this._loggedFailures.has(error)

		if (alreadyLogged) {
			return error
		}

		if (isObject) {
			this._loggedFailures.add(error)
		}

		// Any other error is logged whole: its message is what an operator
		// needs, and the redact of `nestjs-logger` still masks a secret key.
		const coded = codeOf(error)
		const isKnownAppError = isAppError(error)
		// The number `notifications.recipient_invalid` refused, when the caller's
		// fields name no recipient.
		const refusedTo =
			error instanceof NotificationRecipientInvalidError ? error.to : undefined

		this._runtime.logger.error('message failed', {
			...(coded.cause !== undefined && {
				cause: coded.cause,
			}),
			code: coded.code,
			...(coded.code === 'unexpected' && {
				error,
			}),
			...(refusedTo !== undefined && {
				to: refusedTo,
			}),
			...fields,
		})

		if (isKnownAppError) {
			markLogged(error)
		}

		return error
	}

	/** The e-mail's parts, translated with the strict `t` of the resolved locale. */
	private async _renderEmail(
		template: AnyEmailTemplate,
		properties: unknown,
		locale: string,
	): Promise<RenderedEmail> {
		let i18n: ReturnType<NotificationsRuntime['i18n']>

		try {
			i18n = this._runtime.i18n()
		} catch (error) {
			throw new NotificationRenderError('email', template.id, errorName(error))
		}

		if (!i18n) {
			throw new NotificationI18nMissingError('email', template.id)
		}

		let resolved: string
		let t: I18nTranslator

		try {
			resolved = i18n.resolve(locale)
			// Strict: a missing key or a param that fails to format throws, so
			// the render fails (retry, then DLQ) instead of sending the key.
			t = await i18n.get(resolved, {
				strict: true,
			})
		} catch (error) {
			throw new NotificationRenderError('email', template.id, errorName(error))
		}

		return {
			...(await renderTemplate(
				template,
				properties,
				t,
				resolved,
				this._runtime.email.layout,
			)),
			locale: resolved,
		}
	}

	/**
	 * The WhatsApp message's values. The locale is resolved by `I18nService`
	 * when the app registered one — the text itself is Meta's.
	 */
	private _renderWhatsApp(
		template: AnyWhatsAppTemplate,
		properties: unknown,
		locale: string,
	): RenderedWhatsApp {
		let resolved = locale

		try {
			const i18n = this._runtime.i18n()

			if (i18n) {
				resolved = i18n.resolve(locale)
			}
		} catch (error) {
			throw new NotificationRenderError(
				'whatsapp',
				template.id,
				errorName(error),
			)
		}

		const settings = this._runtime.whatsapp.templates?.get(template.id)

		// With `languages`, the caller's own locale picks Meta's code: the
		// app's UI locales must not fold a language the template serves
		// (`fr`) into the fallback before it is matched.
		return renderWhatsAppTemplate(template, properties, resolved, {
			requestedLocale: locale,
			...(settings && {
				resolved: settings,
			}),
		})
	}
}
