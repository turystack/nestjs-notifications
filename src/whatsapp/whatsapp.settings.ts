import type { AnyNotificationTemplate } from '@/notifications.types.js'

import type { AnyWhatsAppTemplate } from '@/whatsapp/whatsapp.define.js'
import type { WhatsAppDelivery } from '@/whatsapp/whatsapp.types.js'

/** A WhatsApp Manager template name: lowercase letters, digits and `_`. */
export const WHATSAPP_TEMPLATE_NAME_PATTERN = /^[a-z0-9_]{1,512}$/

/**
 * One of Meta's language codes for a template: the language in lower case
 * (two or three letters), then, for a regional variant, `_` and the region
 * in upper case — `pt_BR`, `en_US`, `es`, `fr`, `de`, `fil`, `prs_AF`.
 */
export const WHATSAPP_LANGUAGE_PATTERN = /^[a-z]{2,3}(_[A-Z]{2})?$/

/** An environment variable's name: upper snake case. */
const VARIABLE_NAME = /^[A-Z][A-Z0-9_]*$/

/**
 * Where a template's name and languages are set per environment: the names
 * of the variables the app's `ConfigService` reads them from. Never values.
 */
export type WhatsAppTemplateEnvironment = {
	/** The variable holding the languages, comma-separated: `'WHATSAPP_OTP_TEMPLATE_LANGUAGES'`. */
	languages?: string
	/** The variable holding the template's name: `'WHATSAPP_OTP_TEMPLATE_NAME'`. */
	name?: string
}

/**
 * A template's name and languages as one environment sets them — what
 * `whatsapp.templates` of `NotificationsModule.forRoot` takes per template id.
 */
export type WhatsAppTemplateSettings = {
	/**
	 * Meta's codes the template was approved in, in order of preference —
	 * a list, or one string separated by commas: `'pt_BR,en_US,es,fr,de'`.
	 * The first is the fallback.
	 */
	languages?: string | readonly string[] | null
	/** The template's name in WhatsApp Manager: `'acme_otp'`. */
	name?: string | null
}

/** What the module resolved for one template at boot. */
export type ResolvedWhatsAppTemplate = {
	/** Meta's codes, the fallback first; unset — the locale is converted. */
	languages?: readonly string[]
	name: string
}

/** The resolved templates, by id. */
export type ResolvedWhatsAppTemplates = ReadonlyMap<
	string,
	ResolvedWhatsAppTemplate
>

/**
 * Meta's codes in a list or a comma-separated string, trimmed, empty
 * entries dropped. `undefined` when nothing is left.
 */
export function parseWhatsAppLanguages(
	value: string | readonly string[] | null | undefined,
): string[] | undefined {
	if (value === null || value === undefined) {
		return undefined
	}

	const entries =
		typeof value === 'string'
			? value.split(',')
			: [
					...value,
				]
	const codes = entries
		.map((entry) => (typeof entry === 'string' ? entry.trim() : entry))
		.filter((entry) => entry !== '')

	return codes.length > 0 ? (codes as string[]) : undefined
}

/**
 * The first problem of a list of Meta's codes — a code out of Meta's format
 * or one repeated — or `undefined` when there is none.
 */
export function whatsAppLanguagesProblem(
	codes: readonly unknown[],
): string | undefined {
	const seen = new Set<string>()

	for (const code of codes) {
		const valid =
			typeof code === 'string' && WHATSAPP_LANGUAGE_PATTERN.test(code)

		if (!valid) {
			return `'${String(code)}' is not one of Meta's language codes (pt_BR, en_US, es, fr, de)`
		}

		if (seen.has(code)) {
			return `'${code}' is listed twice`
		}

		seen.add(code)
	}

	return undefined
}

/**
 * The code of `languages` a person's locale is sent in, matching language
 * and region: the exact `language_REGION` (`pt-br` → `pt_BR`); then the
 * language alone (`es-ar` → `es`); then the first code of that language
 * (`en` → `en_US`); none — the first code, the fallback.
 *
 * @throws {RangeError} on an empty `languages`.
 */
export function pickWhatsAppLanguage(
	locale: string,
	languages: readonly string[],
): string {
	if (languages.length === 0) {
		throw new RangeError('pickWhatsAppLanguage needs at least one language')
	}

	const [language = '', ...subtags] = locale.trim().split(/[-_]/)
	// A script subtag (`zh-Hant-TW`) is skipped: the region is the 2-letter one.
	const region = subtags.find((subtag) => /^[A-Za-z]{2}$/.test(subtag)) ?? ''
	const base = language.toLowerCase()
	const exact = region === '' ? base : `${base}_${region.toUpperCase()}`

	return (
		languages.find((code) => code === exact) ??
		languages.find((code) => code === base) ??
		languages.find((code) => code.startsWith(`${base}_`)) ??
		(languages[0] as string)
	)
}

/** What {@link resolveWhatsAppTemplates} reads. */
export type ResolveWhatsAppTemplatesInput = {
	delivery: WhatsAppDelivery
	/** A variable's value — `ConfigService.get`; unset, no variable is read. */
	read?: (variable: string) => unknown
	/** `whatsapp.templates` of `forRoot`, by template id. */
	settings?: Readonly<Record<string, WhatsAppTemplateSettings>>
	templates: readonly AnyNotificationTemplate[]
}

/** A value read as a string, trimmed; `undefined` when unset or empty. */
function variable(
	read: ((variable: string) => unknown) | undefined,
	name: string | undefined,
): string | undefined {
	if (!read || !name) {
		return undefined
	}

	const value = read(name)

	return typeof value === 'string' && value.trim() !== ''
		? value.trim()
		: undefined
}

/** A list or a string as it came; anything else, nothing. */
function listOrString(value: unknown): string | readonly string[] | undefined {
	if (typeof value === 'string' || Array.isArray(value)) {
		return value as string | readonly string[]
	}

	return undefined
}

/**
 * Each WhatsApp template's name and languages for this environment, from,
 * in order: `whatsapp.templates[id]`; the variables its `env` names, read
 * through `read`; the `name` and `languages` written in the definition. With
 * no name, `local` delivery sends under the template's id; `meta` fails.
 *
 * @throws {Error} on a setting for an id no WhatsApp template has, a name
 * out of WhatsApp Manager's format, a language out of Meta's, or — with
 * `meta` delivery — a template without a name, or whose `env.languages`
 * variable is empty.
 */
export function resolveWhatsAppTemplates(
	input: ResolveWhatsAppTemplatesInput,
): ResolvedWhatsAppTemplates {
	const whatsApp = input.templates.filter(
		(template): template is AnyWhatsAppTemplate =>
			template.channel === 'whatsapp',
	)
	const ids = new Set(whatsApp.map((template) => template.id))
	const settings = input.settings ?? {}

	for (const id of Object.keys(settings)) {
		if (!ids.has(id)) {
			throw new Error(
				`[NotificationsModule] whatsapp.templates['${id}']: no WhatsApp template has that id — registered: ${
					[
						...ids,
					].join(', ') || 'none'
				}`,
			)
		}
	}

	const resolved = new Map<string, ResolvedWhatsAppTemplate>()

	for (const template of whatsApp) {
		const setting = settings[template.id]
		const env = template.env
		const fromSetting = variable(() => setting?.name, 'name')
		const fromEnv = variable(input.read, env?.name)
		const name = fromSetting ?? fromEnv ?? template.name
		const nameSource = fromSetting
			? `whatsapp.templates['${template.id}'].name`
			: fromEnv
				? (env?.name as string)
				: 'name'

		if (name === undefined) {
			if (input.delivery !== 'local') {
				throw new Error(
					`[NotificationsModule] WhatsApp template '${template.id}' has no name in WhatsApp Manager — set ${env?.name ? `${env.name} (declared in the app's config schema, which ConfigService reads)` : `whatsapp.templates['${template.id}'].name`} (WHATSAPP_DELIVERY is ${input.delivery})`,
				)
			}
		} else if (!WHATSAPP_TEMPLATE_NAME_PATTERN.test(name)) {
			throw new Error(
				`[NotificationsModule] WhatsApp template '${template.id}': ${nameSource} '${name}' is not a WhatsApp Manager name — lowercase letters, digits and _`,
			)
		}

		const settingLanguages = parseWhatsAppLanguages(setting?.languages)
		// A schema may hand the variable already split into a list.
		const envLanguages =
			input.read && env?.languages
				? parseWhatsAppLanguages(listOrString(input.read(env.languages)))
				: undefined
		const languages =
			settingLanguages ?? envLanguages ?? template.languages ?? undefined
		const languagesSource = settingLanguages
			? `whatsapp.templates['${template.id}'].languages`
			: envLanguages
				? (env?.languages as string)
				: 'languages'

		if (languages) {
			const problem = whatsAppLanguagesProblem(languages)

			if (problem) {
				throw new Error(
					`[NotificationsModule] WhatsApp template '${template.id}': ${languagesSource} — ${problem}`,
				)
			}
		} else if (input.delivery !== 'local' && env?.languages) {
			throw new Error(
				`[NotificationsModule] WhatsApp template '${template.id}' has no languages — set ${env.languages} (declared in the app's config schema, which ConfigService reads): Meta's codes it was approved in, comma-separated (pt_BR,en_US,es) (WHATSAPP_DELIVERY is ${input.delivery})`,
			)
		}

		resolved.set(template.id, {
			name: name ?? template.id,
			...(languages && {
				languages: [
					...languages,
				],
			}),
		})
	}

	return resolved
}

/**
 * A template's name and languages without a resolution at boot — the
 * testing module's, or a runtime built by hand: the definition's, the id
 * standing in for a name it lacks.
 */
export function definedWhatsAppTemplate(
	template: AnyWhatsAppTemplate,
): ResolvedWhatsAppTemplate {
	return {
		name: template.name ?? template.id,
		...(template.languages && {
			languages: [
				...template.languages,
			],
		}),
	}
}

/** Checks an `env` of a definition: upper snake case names. */
export function assertWhatsAppEnvironment(
	definer: string,
	id: string,
	env: unknown,
): void {
	if (env === undefined) {
		return
	}

	const record = env as Record<string, unknown> | null
	const valid =
		typeof record === 'object' &&
		record !== null &&
		Object.keys(record).every(
			(key) =>
				(key === 'name' || key === 'languages') &&
				(record[key] === undefined ||
					(typeof record[key] === 'string' &&
						VARIABLE_NAME.test(record[key] as string))),
		)

	if (!valid) {
		throw new Error(
			`[${definer}] '${id}' env: { name?, languages? } — the names of the variables that set them, upper snake case (WHATSAPP_OTP_TEMPLATE_NAME)`,
		)
	}
}
