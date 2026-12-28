import type { I18nTranslator } from '@turystack/nestjs-i18n'
import { Html, Text } from 'react-email'
import { describe, expect, expectTypeOf, it } from 'vitest'

import { NotificationRenderError } from '@/notifications.errors.js'
import {
	fixtureTranslator,
	type InviteProperties,
	inviteEmail,
	type receiptEmail,
} from '@/templates.fixture.js'
import { keyTranslator } from '@/testing.js'

import { defineEmail, type EmailProperties } from '@/email/email.define.js'
import { errorName, renderTemplate } from '@/email/email.render.js'

describe('defineEmail', () => {
	it('returns a frozen template', () => {
		expect(Object.isFrozen(inviteEmail)).toBe(true)
		expect(inviteEmail.id).toBe('iam.invite')
	})

	it.each([
		'invite',
		'IAM.invite',
		'iam.',
		'.invite',
		'iam invite',
		'',
	])('refuses the id %j', (id) => {
		expect(() =>
			defineEmail({
				id,
				render: () => <Html />,
				subject: () => 's',
			}),
		).toThrow(/lowercase and dot-separated/)
	})

	it.each([
		'iam.invite',
		'billing.invoice_paid',
		'iam.members.role-changed',
	])('accepts the id %j', (id) => {
		expect(
			defineEmail({
				id,
				render: () => <Html />,
				subject: () => 's',
			}).id,
		).toBe(id)
	})

	it('types properties from the generic or the schema', () => {
		expectTypeOf<
			EmailProperties<typeof inviteEmail>
		>().toEqualTypeOf<InviteProperties>()
		// send takes the schema's input; the template reads its output
		expectTypeOf<EmailProperties<typeof receiptEmail>>().toEqualTypeOf<{
			amount: number
			paidAt: unknown
		}>()
		expectTypeOf<Parameters<typeof receiptEmail.subject>[1]>().toEqualTypeOf<{
			amount: number
			paidAt: Date
		}>()
		expectTypeOf<
			Parameters<typeof inviteEmail.subject>[0]
		>().toEqualTypeOf<I18nTranslator>()
	})

	it('types t by the I18nRegistry: keys and params', () => {
		const typed = defineEmail<InviteProperties>({
			id: 'iam.typed',
			render: (t, properties) => (
				<Html>
					<Text>
						{t('iam.emails.invite.body', {
							// @ts-expect-error `inviter` is the param, not `inviterName`
							inviterName: properties.inviterName,
						})}
					</Text>
				</Html>
			),
			subject: (t, properties) =>
				// @ts-expect-error not a key of the registered messages
				t('iam.emails.invite.title', {
					orgName: properties.orgName,
				}),
		})

		expect(typed.id).toBe('iam.typed')
	})
})

describe('renderTemplate', () => {
	const properties = {
		inviterName: 'Ana',
		orgName: 'Acme',
		url: 'https://app.acme.com/invite/1',
	}

	it('renders subject, HTML and the plain text derived from it', async () => {
		const rendered = await renderTemplate(
			inviteEmail,
			properties,
			fixtureTranslator('en'),
			'en',
		)

		expect(rendered.subject).toBe('Invitation to Acme')
		expect(rendered.html).toContain('Ana invited you to the team.')
		expect(rendered.text).toContain('Ana invited you to the team.')
		expect(rendered.text).toContain('Accept invite')
		expect(rendered.text).not.toContain('<')
	})

	it('renders pt-BR from its own messages', async () => {
		const rendered = await renderTemplate(
			inviteEmail,
			properties,
			fixtureTranslator('pt-BR'),
			'pt-BR',
		)

		expect(rendered.subject).toBe('Convite para Acme')
		expect(rendered.text).toContain('Ana convidou você para a equipe.')
		expect(rendered.text).toContain('Aceitar convite')
	})

	it('reads keys and params from keyTranslator', async () => {
		const rendered = await renderTemplate(
			inviteEmail,
			properties,
			keyTranslator(),
			'en',
		)

		expect(rendered.subject).toBe(
			'iam.emails.invite.subject {"orgName":"Acme"}',
		)
		expect(rendered.html).toContain('iam.emails.invite.body')
		expect(rendered.text).toContain('iam.emails.invite.cta')
	})

	it('refuses an empty subject', async () => {
		const blank = defineEmail({
			id: 'iam.blank',
			render: () => <Html />,
			subject: () => '  ',
		})

		await expect(
			renderTemplate(blank, {}, keyTranslator(), 'en'),
		).rejects.toMatchObject({
			cause: 'empty_subject',
			code: 'notifications.render_failed',
			message: 'The message could not be rendered.',
		})
	})

	it('wraps a throwing body with the error name only', async () => {
		const broken = defineEmail({
			id: 'iam.broken',
			render: () => {
				throw new RangeError('code 482913')
			},
			subject: () => 's',
		})

		const error = await renderTemplate(broken, {}, keyTranslator(), 'en').catch(
			(caught: unknown) => caught,
		)

		expect(error).toBeInstanceOf(NotificationRenderError)
		expect(error).toMatchObject({
			cause: 'RangeError',
			metadata: undefined,
			template: 'iam.broken',
		})
		expect(JSON.stringify(error)).not.toContain('482913')
	})

	it('passes the locale to the template', async () => {
		const dated = defineEmail({
			id: 'iam.dated',
			render: (_t, _properties, { locale }) => (
				<Html>
					<Text>{locale}</Text>
				</Html>
			),
			subject: (_t, _properties, { locale }) => `in ${locale}`,
		})

		const rendered = await renderTemplate(dated, {}, keyTranslator(), 'pt-BR')

		expect(rendered.subject).toBe('in pt-BR')
		expect(rendered.text).toContain('pt-BR')
	})

	it('errorName keeps only the class name', () => {
		expect(errorName(new TypeError('x'))).toBe('TypeError')
		expect(errorName('x')).toBeUndefined()
	})
})
