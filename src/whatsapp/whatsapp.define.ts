import type { z } from 'zod'

import {
	assertDefinitionId,
	recordTemplateArchitecture,
} from '@/architecture.registry.js'

import {
	assertWhatsAppEnvironment,
	WHATSAPP_TEMPLATE_NAME_PATTERN,
	type WhatsAppTemplateEnvironment,
	whatsAppLanguagesProblem,
} from '@/whatsapp/whatsapp.settings.js'
import type { WhatsAppDeliveryPolicy } from '@/whatsapp/whatsapp.types.js'

/** A text parameter of a template component: `{{1}}`, or a named `{{code}}`. */
export type WhatsAppTextParameter = {
	/** The variable's name, for a template created with named parameters. */
	parameter_name?: string
	text: string
	type: 'text'
}

/** A parameter of a button: the text of a URL suffix, a coupon or a payload. */
export type WhatsAppButtonParameter =
	| WhatsAppTextParameter
	| {
			coupon_code: string
			type: 'coupon_code'
	  }
	| {
			payload: string
			type: 'payload'
	  }

/**
 * One component of a template message as Meta's Cloud API takes it: the
 * values of the header's and the body's variables, and of a button's.
 * The template itself — its text, its buttons — lives in WhatsApp Manager,
 * approved there; the message carries only the values.
 */
export type WhatsAppComponent =
	| {
			parameters: readonly WhatsAppTextParameter[]
			type: 'body' | 'header'
	  }
	| {
			/** The button's position in the template, from `'0'`. */
			index: string
			parameters: readonly WhatsAppButtonParameter[]
			/** `url` also carries an authentication template's copy-code button. */
			sub_type: 'copy_code' | 'quick_reply' | 'url'
			type: 'button'
	  }

/** What a template's `components` and `language` receive besides the properties. */
export type WhatsAppRenderContext = {
	/** Meta's language code the message is sent in: `'pt_BR'`, `'en_US'`. */
	language: string
	/** The locale the caller passed, resolved by `I18nService` when the app has one. */
	locale: string
}

/**
 * One WhatsApp message: a template approved in WhatsApp Manager (`name`, in
 * the languages it was approved in) and the values its variables take. The
 * name and the languages may be written here or set per environment —
 * `env` names the variables, `whatsapp.templates` of `forRoot` overrides.
 * `P` is the properties the template reads; `I` the properties `send`
 * takes — the schema's input, `P` without a schema.
 */
export type WhatsAppTemplate<P = unknown, I = P> = Readonly<{
	/** The channel: set by `defineWhatsApp`, read by the service and the worker. */
	channel: 'whatsapp'
	/** The values of the template's variables, by component. */
	components: (
		properties: P,
		context: WhatsAppRenderContext,
	) => readonly WhatsAppComponent[]
	/**
	 * Stable id — it travels in the event, and the worker looks the template
	 * up by it. Lowercase, dot-separated, domain first: `'iam.code'`. An
	 * e-mail and a WhatsApp template may share one: the channel tells them
	 * apart.
	 */
	id: string
	/**
	 * The variables that set `name` and `languages` per environment, read
	 * through the app's `ConfigService` at boot:
	 * `{ name: 'WHATSAPP_OTP_TEMPLATE_NAME', languages: 'WHATSAPP_OTP_TEMPLATE_LANGUAGES' }`.
	 * With `WHATSAPP_DELIVERY=meta`, an empty one fails the boot naming it.
	 * Names only — the architecture document lists them, never a value.
	 */
	env?: WhatsAppTemplateEnvironment
	/**
	 * Meta's language code for a resolved locale, when no `languages` is set
	 * (here, by `env` or by `forRoot`). Unset, {@link toWhatsAppLanguage}:
	 * `pt-br` → `pt_BR`, `en` → `en`. The template must be approved in that
	 * language.
	 */
	language?: (locale: string) => string
	/**
	 * Meta's codes the template was approved in, the fallback first:
	 * `['pt_BR', 'en_US', 'es', 'fr', 'de']`. Set (here, by `env` or by
	 * `forRoot`), the person's locale picks one by language and region
	 * (`pt-br` → `pt_BR`, `en` → `en_US`) and a locale none serves gets the
	 * first — the locale is never converted, nor resolved against the app's
	 * UI locales. A `env.languages` or `forRoot` value replaces this one.
	 */
	languages?: readonly string[]
	/**
	 * How the Cloud API transport retries this template's messages and how
	 * long one attempt may take — see {@link WhatsAppDeliveryPolicy}. Unset:
	 * `'safe'` retries, the transport's timeout.
	 */
	delivery?: WhatsAppDeliveryPolicy
	/**
	 * The template's name in WhatsApp Manager: `'acme_otp'`. Unset,
	 * `env.name` or `forRoot` sets it; with none, `local` delivery uses the
	 * id and `meta` fails the boot.
	 */
	name?: string
	/**
	 * Validates the properties on `send` and again in the worker. Optional;
	 * when set, `P` (output) and `I` (input) are inferred from it.
	 */
	properties?: z.ZodType<P, I>
}>

/** What {@link defineWhatsApp} takes: the template without its channel. */
export type WhatsAppTemplateDefinition<P = unknown, I = P> = Omit<
	WhatsAppTemplate<P, I>,
	'channel'
>

/** A WhatsApp template of any properties — what the registry holds. */
// biome-ignore lint/suspicious/noExplicitAny: a registry holds every properties type
export type AnyWhatsAppTemplate = WhatsAppTemplate<any, any>

/** The properties `send` takes for a WhatsApp template — the schema's input. */
export type WhatsAppProperties<T> =
	T extends WhatsAppTemplate<infer _P, infer I> ? I : never

/**
 * One attempt's ceiling for an authentication template's message, unless its
 * `delivery` says otherwise: a sign-in code that arrives late is worth little.
 */
export const WHATSAPP_AUTHENTICATION_TIMEOUT_MILLISECONDS = 5_000

/** The longest one-time password an authentication template carries. */
export const WHATSAPP_CODE_MAX_LENGTH = 15

/**
 * Meta's language code for a locale: the language in lower case, every
 * subtag after it in upper case, joined by `_` — `pt-br` → `pt_BR`,
 * `en-us` → `en_US`, `en` → `en`.
 */
export function toWhatsAppLanguage(locale: string): string {
	const [language = '', ...subtags] = locale.trim().split(/[-_]/)

	return [
		language.toLowerCase(),
		...subtags.map((subtag) => subtag.toUpperCase()),
	].join('_')
}

function assertTemplateName(definer: string, id: string, name: unknown): void {
	if (name === undefined) {
		return
	}

	const validName =
		typeof name === 'string' && WHATSAPP_TEMPLATE_NAME_PATTERN.test(name)

	if (!validName) {
		throw new Error(
			`[${definer}] '${id}' name: the template's name in WhatsApp Manager — lowercase letters, digits and _`,
		)
	}
}

function assertLanguages(
	definer: string,
	id: string,
	languages: unknown,
	language: unknown,
): void {
	if (languages === undefined) {
		return
	}

	if (!Array.isArray(languages) || languages.length === 0) {
		throw new Error(
			`[${definer}] '${id}' languages: a list of Meta's language codes, the fallback first — ['pt_BR', 'en_US', 'es']`,
		)
	}

	const problem = whatsAppLanguagesProblem(languages)

	if (problem) {
		throw new Error(`[${definer}] '${id}' languages: ${problem}`)
	}

	if (language !== undefined) {
		throw new Error(
			`[${definer}] '${id}' takes languages or language, not both — languages already picks the code of each locale`,
		)
	}
}

/**
 * Declares one WhatsApp template message. A topic's `whatsapp.template`
 * names it; `NotificationsModule.forRoot({ topics })` registers it with the
 * topic.
 *
 * @example
 * ```ts
 * export const orderShippedWhatsApp = defineWhatsApp<{ order_number: string }>({
 *   id: 'orders.shipped',
 *   name: 'order_shipped',
 *   components: (properties) => [
 *     { type: 'body', parameters: [{ type: 'text', text: properties.order_number }] },
 *   ],
 * })
 * ```
 *
 * @throws {Error} when the id is not `domain.name`, the name is not a
 * WhatsApp Manager name, `languages` holds a code out of Meta's format (or
 * comes with `language`), `env` names a variable out of upper snake case,
 * or `components` is not a function.
 */
export function defineWhatsApp<Properties, Input = Properties>(
	template: WhatsAppTemplateDefinition<Properties, Input>,
): WhatsAppTemplate<Properties, Input> {
	assertDefinitionId('defineWhatsApp', template.id)
	assertTemplateName('defineWhatsApp', template.id, template.name)
	assertLanguages(
		'defineWhatsApp',
		template.id,
		template.languages,
		template.language,
	)
	assertWhatsAppEnvironment('defineWhatsApp', template.id, template.env)

	const hasComponents = typeof template.components === 'function'

	if (!hasComponents) {
		throw new Error(
			`[defineWhatsApp] '${template.id}' needs components: (properties) => [...] — the values of the template's variables`,
		)
	}

	recordTemplateArchitecture(
		'whatsapp',
		{
			id: template.id,
			...(template.name !== undefined && {
				name: template.name,
			}),
			...(template.env && {
				env: {
					...template.env,
				},
			}),
			...(template.languages && {
				languages: [
					...template.languages,
				],
			}),
			...(typeof template.language === 'function' && {
				language: template.language,
			}),
		},
		true,
	)

	return Object.freeze({
		...template,
		channel: 'whatsapp',
	})
}

/** What {@link defineWhatsAppAuthentication} takes. */
export type WhatsAppAuthenticationDefinition<P, I = P> = Omit<
	WhatsAppTemplateDefinition<P, I>,
	'components'
> & {
	/** The one-time password, read from the properties: at most 15 characters. */
	code: (properties: P) => string
}

/**
 * Declares an **authentication** template — Meta's category for one-time
 * passwords — with its copy-code button: the code goes into the body's one
 * variable and into the button (`sub_type: 'url'`, `index: '0'`), as the
 * Cloud API requires. A code above 15 characters fails the render.
 *
 * @example
 * ```ts
 * // The name and languages per environment, read through ConfigService:
 * // WHATSAPP_OTP_TEMPLATE_NAME=acme_otp
 * // WHATSAPP_OTP_TEMPLATE_LANGUAGES=pt_BR,en_US,es,fr,de
 * export const codeWhatsApp = defineWhatsAppAuthentication({
 *   id: 'iam.code',
 *   env: {
 *     name: 'WHATSAPP_OTP_TEMPLATE_NAME',
 *     languages: 'WHATSAPP_OTP_TEMPLATE_LANGUAGES',
 *   },
 *   properties: z.object({ code: z.string() }),
 *   code: (properties) => properties.code,
 * })
 * ```
 */
export function defineWhatsAppAuthentication<Properties, Input = Properties>(
	definition: WhatsAppAuthenticationDefinition<Properties, Input>,
): WhatsAppTemplate<Properties, Input> {
	const { code, ...template } = definition
	const hasCode = typeof code === 'function'

	if (!hasCode) {
		throw new Error(
			`[defineWhatsAppAuthentication] '${definition.id}' needs code: (properties) => the one-time password`,
		)
	}

	const defined = defineWhatsApp<Properties, Input>({
		...template,
		components: (properties) => {
			const value = code(properties)
			const validCode =
				typeof value === 'string' &&
				value.trim() !== '' &&
				value.length <= WHATSAPP_CODE_MAX_LENGTH

			if (!validCode) {
				throw new RangeError(
					`one-time password must be 1 to ${WHATSAPP_CODE_MAX_LENGTH} characters`,
				)
			}

			return [
				{
					parameters: [
						{
							text: value,
							type: 'text',
						},
					],
					type: 'body',
				},
				{
					index: '0',
					parameters: [
						{
							text: value,
							type: 'text',
						},
					],
					sub_type: 'url',
					type: 'button',
				},
			]
		},
		delivery: {
			timeoutMilliseconds: WHATSAPP_AUTHENTICATION_TIMEOUT_MILLISECONDS,
			...template.delivery,
		},
	})

	recordTemplateArchitecture('whatsapp', {
		category: 'authentication',
		id: definition.id,
	})

	return defined
}
