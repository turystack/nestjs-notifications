import { NotificationRenderError } from '@/notifications.errors.js'

import { errorName } from '@/email/email.render.js'
import {
	type AnyWhatsAppTemplate,
	toWhatsAppLanguage,
	type WhatsAppComponent,
} from '@/whatsapp/whatsapp.define.js'
import {
	definedWhatsAppTemplate,
	pickWhatsAppLanguage,
	type ResolvedWhatsAppTemplate,
} from '@/whatsapp/whatsapp.settings.js'
import type { RenderedWhatsApp } from '@/whatsapp/whatsapp.types.js'

/** A string with something in it. */
function filled(value: unknown): value is string {
	return typeof value === 'string' && value.trim() !== ''
}

/** Whether every parameter of a component carries a value. */
function filledComponent(component: WhatsAppComponent): boolean {
	const parameters = (
		component as {
			parameters?: unknown
		}
	).parameters

	const isList = Array.isArray(parameters)

	if (!isList) {
		return false
	}

	return parameters.every((parameter: Record<string, unknown>) => {
		if (parameter?.type === 'text') {
			return filled(parameter.text)
		}

		if (parameter?.type === 'coupon_code') {
			return filled(parameter.coupon_code)
		}

		if (parameter?.type === 'payload') {
			return filled(parameter.payload)
		}

		return false
	})
}

/** What {@link renderWhatsAppTemplate} takes besides the template. */
export type WhatsAppRenderOptions = {
	/**
	 * The locale the caller passed, before the app resolved it — what
	 * `languages` is matched against. Unset, `locale`.
	 */
	requestedLocale?: string
	/**
	 * The name and languages the module resolved for this environment.
	 * Unset, the definition's (the id standing in for a missing name).
	 */
	resolved?: ResolvedWhatsAppTemplate
}

/**
 * The values a WhatsApp template's message carries: its name in WhatsApp
 * Manager, Meta's language code for the locale and the components with
 * their parameters. Nothing is translated here — the text is Meta's,
 * approved per language.
 *
 * The code: with `languages` (resolved or defined), the one the caller's
 * locale picks by language and region, the first when none serves it
 * ({@link pickWhatsAppLanguage}); without, the template's `language` of the
 * resolved locale, or {@link toWhatsAppLanguage}.
 *
 * @throws {NotificationRenderError} when `components` or `language` throws (a
 * code above 15 characters: cause `RangeError`), returns no list, or a
 * parameter has no value (cause `empty_parameter`).
 */
export function renderWhatsAppTemplate(
	template: AnyWhatsAppTemplate,
	properties: unknown,
	locale: string,
	options: WhatsAppRenderOptions = {},
): RenderedWhatsApp {
	const settings = options.resolved ?? definedWhatsAppTemplate(template)
	let language: string
	let components: readonly WhatsAppComponent[]

	try {
		language = settings.languages?.length
			? pickWhatsAppLanguage(
					options.requestedLocale ?? locale,
					settings.languages,
				)
			: template.language
				? template.language(locale)
				: toWhatsAppLanguage(locale)
		components = template.components(properties, {
			language,
			locale,
		})
	} catch (error) {
		throw new NotificationRenderError('whatsapp', template.id, errorName(error))
	}

	const hasLanguage = filled(language)

	if (!hasLanguage) {
		throw new NotificationRenderError('whatsapp', template.id, 'empty_language')
	}

	const hasComponents = Array.isArray(components)

	if (!hasComponents) {
		throw new NotificationRenderError('whatsapp', template.id, 'no_components')
	}

	const everyFilled = components.every(filledComponent)

	if (!everyFilled) {
		throw new NotificationRenderError(
			'whatsapp',
			template.id,
			'empty_parameter',
		)
	}

	return {
		components,
		language,
		locale,
		name: settings.name,
	}
}
