import type { I18nTranslator } from '@turystack/nestjs-i18n'
import { Button, Html, Text } from 'react-email'
import { createTranslator } from 'use-intl/core'
import { z } from 'zod'

import type { AnyNotificationTemplate } from '@/notifications.types.js'

import { defineEmail } from '@/email/email.define.js'
import { MemoryNotificationRecipients } from '@/recipients/memory.recipients.js'
import { type AnyTopic, defineTopic } from '@/topic/topic.define.js'
import {
	defineWhatsApp,
	defineWhatsAppAuthentication,
} from '@/whatsapp/whatsapp.define.js'

/** An app's base-locale messages, as `src/i18n/en` would export them. */
export const en = {
	iam: {
		emails: {
			invite: {
				body: '{inviter} invited you to the team.',
				cta: 'Accept invite',
				footer:
					'This link expires in 7 days. If you did not expect it, ignore this email.',
				subject: 'Invitation to {orgName}',
			},
			member_joined: {
				subject: '{name} joined {orgName}',
			},
			welcome: {
				body: '{name}, your account is ready.',
				subject: 'Welcome, {name}',
			},
		},
	},
} as const

export type FixtureMessages = typeof en

export const ptBr = {
	iam: {
		emails: {
			invite: {
				body: '{inviter} convidou você para a equipe.',
				cta: 'Aceitar convite',
				footer:
					'Este link expira em 7 dias. Se não esperava, ignore este email.',
				subject: 'Convite para {orgName}',
			},
			member_joined: {
				subject: '{name} entrou em {orgName}',
			},
			welcome: {
				body: '{name}, sua conta está pronta.',
				subject: 'Boas-vindas, {name}',
			},
		},
	},
}

// What the app registers once; every template's `t` is typed by it.
declare module '@turystack/nestjs-i18n' {
	interface I18nRegistry {
		messages: FixtureMessages
	}
}

/** The `t` `I18nService.get` returns for `en` and `pt-BR`. */
export function fixtureTranslator(locale: string): I18nTranslator {
	return createTranslator({
		locale,
		messages: (locale === 'pt-BR' ? ptBr : en) as FixtureMessages,
		timeZone: 'UTC',
	})
}

export type InviteProperties = {
	inviterName: string
	orgName: string
	url: string
}

/** Properties typed by a generic, no schema. */
export const inviteEmail = defineEmail<InviteProperties>({
	id: 'iam.invite',
	render: (t, properties) => (
		<Html>
			<Text>
				{t('iam.emails.invite.body', {
					inviter: properties.inviterName,
				})}
			</Text>
			<Button href={properties.url}>{t('iam.emails.invite.cta')}</Button>
		</Html>
	),
	subject: (t, properties) =>
		t('iam.emails.invite.subject', {
			orgName: properties.orgName,
		}),
})

/** Properties typed and validated by a Zod schema. */
export const receiptEmail = defineEmail({
	id: 'billing.receipt',
	properties: z.object({
		amount: z.number().positive(),
		paidAt: z.coerce.date(),
	}),
	render: (_t, properties, { locale }) => (
		<Html>
			<Text>
				{new Intl.NumberFormat(locale, {
					currency: 'USD',
					style: 'currency',
				}).format(properties.amount)}{' '}
				on {properties.paidAt.toISOString().slice(0, 10)}
			</Text>
		</Html>
	),
	subject: (_t, properties) => `Receipt ${properties.amount}`,
})

/** An authentication template: the code in the body and in the copy-code button. */
export const codeWhatsApp = defineWhatsAppAuthentication({
	code: (properties) => properties.code,
	id: 'iam.code',
	name: 'sign_in_code',
	properties: z.object({
		code: z.string().min(4),
	}),
})

/** A template of its own components: a body variable and a URL button suffix. */
export const shippedWhatsApp = defineWhatsApp<{
	order_number: string
	tracking: string
}>({
	components: (properties) => [
		{
			parameters: [
				{
					text: properties.order_number,
					type: 'text',
				},
			],
			type: 'body',
		},
		{
			index: '0',
			parameters: [
				{
					text: properties.tracking,
					type: 'text',
				},
			],
			sub_type: 'url',
			type: 'button',
		},
	],
	id: 'orders.shipped',
	language: (locale) => (locale.startsWith('pt') ? 'pt_BR' : 'en_US'),
	name: 'order_shipped',
})

/**
 * One topic per template, so a channel's test registers its templates the
 * way an app does — through the topics that send them. The topic is
 * `fixture.<channel>_<template id>`, with a payload that takes anything: the
 * template's own schema is what the test exercises.
 */
export function fixtureTopics(
	templates: readonly AnyNotificationTemplate[],
): AnyTopic[] {
	return templates.map((template) =>
		defineTopic({
			category: 'fixture',
			channels:
				template.channel === 'email'
					? {
							email: {
								template,
							},
						}
					: {
							whatsapp: {
								template,
							},
						},
			id: `fixture.${template.channel}_${template.id.replaceAll('.', '_')}`,
			payload: z.record(z.string(), z.unknown()),
			recipients: 'listed',
		}),
	)
}

/** The recipients adapter of a test app that never resolves people. */
export class FixtureRecipients extends MemoryNotificationRecipients {}
