import type { I18nTranslator } from '@turystack/nestjs-i18n'
import type { ReactElement } from 'react'
import type { z } from 'zod'

import {
	assertDefinitionId,
	recordTemplateArchitecture,
} from '@/architecture.registry.js'

/** What a template's `subject` and `render` receive besides `t` and properties. */
export type EmailRenderContext = {
	/** The resolved locale — for `Intl` dates and numbers. */
	locale: string
}

/**
 * One e-mail: a stable id the worker finds it by, the subject and the body.
 * `P` is the properties the template reads; `I` the properties `send`
 * takes — the schema's input, `P` without a schema. `t` is
 * `I18nService.get(locale)`'s, typed by the `I18nRegistry` of
 * `@turystack/nestjs-i18n`.
 */
export type EmailTemplate<P = unknown, I = P> = Readonly<{
	/** The channel: set by `defineEmail`, read by the service and the worker. */
	channel: 'email'
	/**
	 * Stable id — it travels in the event, and the worker looks the template up
	 * by it. Lowercase, dot-separated, domain first: `'iam.invite'`.
	 */
	id: string
	/**
	 * The line an inbox shows after the subject. Optional; read only when the
	 * module has a `layout`, which writes it into the message.
	 */
	preview?: (
		t: I18nTranslator,
		properties: P,
		context: EmailRenderContext,
	) => string
	/**
	 * Validates the properties on `send` and again in the worker. Optional;
	 * when set, `P` (output) and `I` (input) are inferred from it.
	 */
	properties?: z.ZodType<P, I>
	/**
	 * The message's body. With `email.layout` set it is only the content —
	 * `EmailHeading`, `EmailText`, `EmailButton`, `EmailCode` — and the module
	 * wraps it in `EmailLayout`; without one, it is the whole document.
	 */
	render: (
		t: I18nTranslator,
		properties: P,
		context: EmailRenderContext,
	) => ReactElement
	subject: (
		t: I18nTranslator,
		properties: P,
		context: EmailRenderContext,
	) => string
}>

/** What {@link defineEmail} takes: the template without its channel. */
export type EmailTemplateDefinition<P = unknown, I = P> = Omit<
	EmailTemplate<P, I>,
	'channel'
>

/** An e-mail template of any properties — what the registry holds. */
// biome-ignore lint/suspicious/noExplicitAny: a registry holds every properties type
export type AnyEmailTemplate = EmailTemplate<any, any>

/** The properties `send` takes for an e-mail template — the schema's input. */
export type EmailProperties<T> =
	T extends EmailTemplate<infer _P, infer I> ? I : never

/**
 * Declares one e-mail. A topic's `email.template` names it;
 * `NotificationsModule.forRoot({ topics })` registers it with the topic.
 *
 * @example
 * ```tsx
 * export const inviteEmail = defineEmail<InviteProperties>({
 *   id: 'iam.invite',
 *   subject: (t, properties) => t('iam.emails.invite.subject', { orgName: properties.org_name }),
 *   render: (t, properties) => (
 *     <>
 *       <EmailText>{t('iam.emails.invite.body', { inviter: properties.inviter_name })}</EmailText>
 *       <EmailButton href={properties.url}>{t('iam.emails.invite.cta')}</EmailButton>
 *     </>
 *   ),
 * })
 * ```
 *
 * @throws {Error} when the id is not `domain.name` (lowercase, dot-separated).
 */
export function defineEmail<Properties, Input = Properties>(
	template: EmailTemplateDefinition<Properties, Input>,
): EmailTemplate<Properties, Input> {
	assertDefinitionId('defineEmail', template.id)
	recordTemplateArchitecture(
		'email',
		{
			id: template.id,
		},
		true,
	)

	return Object.freeze({
		...template,
		channel: 'email',
	})
}
