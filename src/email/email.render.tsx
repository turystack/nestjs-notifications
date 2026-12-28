import { render, toPlainText } from '@react-email/render'
import type { I18nTranslator } from '@turystack/nestjs-i18n'

import { NotificationRenderError } from '@/notifications.errors.js'

import type { AnyEmailTemplate } from '@/email/email.define.js'
import {
	EmailLayout,
	type EmailLayoutOptions,
	translateLayout,
} from '@/email/email.layout.js'

/** Subject, HTML and plain text of one template, rendered server-side. */
export type RenderedParts = {
	html: string
	subject: string
	text: string
}

/**
 * The thrown value's class name — never its message, which may quote a
 * property, and a property can be a secret (the sign-in code, a link's token).
 */
export function errorName(error: unknown): string | undefined {
	return error instanceof Error ? error.name : undefined
}

/**
 * Renders a template with `@react-email/render`: the subject from `subject`,
 * the HTML from `render` — inside {@link EmailLayout} when `layout` is set,
 * with the template's `preview` and the layout's words translated by the
 * same strict `t` — and the plain text derived from the HTML.
 *
 * @throws {NotificationRenderError} when the template throws — a key the strict
 * `t` cannot translate (missing, or a param that fails to format: cause
 * `I18nMessageFailedError`), a bad prop — or yields an empty subject.
 */
export async function renderTemplate(
	template: AnyEmailTemplate,
	properties: unknown,
	t: I18nTranslator,
	locale: string,
	layout?: EmailLayoutOptions,
): Promise<RenderedParts> {
	try {
		const context = {
			locale,
		}
		const subject = template.subject(t, properties, context)

		if (typeof subject !== 'string') {
			throw new NotificationRenderError('email', template.id, 'empty_subject')
		}

		const trimmedSubject = subject.trim()

		if (trimmedSubject === '') {
			throw new NotificationRenderError('email', template.id, 'empty_subject')
		}

		const body = template.render(t, properties, context)
		const document = layout ? (
			<EmailLayout
				brand={layout.brand}
				copy={translateLayout(t, layout)}
				locale={locale}
				preview={template.preview?.(t, properties, context)}
			>
				{body}
			</EmailLayout>
		) : (
			body
		)
		const html = await render(document)

		return {
			html,
			subject,
			text: toPlainText(html),
		}
	} catch (error) {
		if (error instanceof NotificationRenderError) {
			throw error
		}

		throw new NotificationRenderError('email', template.id, errorName(error))
	}
}
