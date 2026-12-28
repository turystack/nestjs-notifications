import { Html, Text } from 'react-email'
import { z } from 'zod'

import { codeWhatsApp } from '@/templates.fixture.js'

import { defineEmail } from '@/email/email.define.js'
import type { NotificationRecipient } from '@/recipients/recipients.types.js'
import { defineTopic } from '@/topic/topic.define.js'
import { defineWhatsApp } from '@/whatsapp/whatsapp.define.js'

/** The fixture's `t` without the app's typed keys: these keys are the fixture's own. */
function text(
	translate: unknown,
	key: string,
	values?: Record<string, string>,
): string {
	return (
		translate as (key: string, values?: Record<string, string>) => string
	)(key, values)
}

/** The e-mail of a gear received in custody. */
export const stayReceivedEmail = defineEmail({
	id: 'custody.stay_received',
	properties: z.object({
		custody_stay_id: z.string(),
		gear_name: z.string(),
	}),
	render: (t, properties) => (
		<Html>
			<Text>
				{text(t, 'custody.stay_received.body', {
					gear: properties.gear_name,
				})}
			</Text>
		</Html>
	),
	subject: (t) => text(t, 'custody.stay_received.subject'),
})

/** A member's gear arrived: inbox, e-mail, push and the open inbox. */
export const stayReceived = defineTopic({
	audience: 'member',
	category: 'custody',
	channels: {
		email: {
			template: stayReceivedEmail,
		},
		inApp: true,
		push: (translate, payload) => ({
			body: payload.gear_name,
			open: `/custody/stays/${payload.custody_stay_id}`,
			title: text(translate, 'custody.stay_received.title'),
		}),
		realtime: true,
	},
	id: 'custody.stay_received',
	payload: z.object({
		custody_stay_id: z.string(),
		gear_name: z.string(),
	}),
	recipients: 'listed',
})

/**
 * A stay left past its date, told to the team of the workspace (or of the
 * organization) — outside `fixtureTopicList`, for the tests of a team topic.
 */
export const stayOverdue = defineTopic({
	audience: 'console',
	category: 'custody',
	channels: {
		inApp: true,
	},
	id: 'custody.stay_overdue',
	notifyActor: false,
	payload: z.object({
		custody_stay_id: z.string(),
		gear_name: z.string(),
	}),
	recipients: 'team',
})

/** A chat message: only a push. */
export const chatMessageReceived = defineTopic({
	category: 'chat',
	channels: {
		push: (translate, payload) => ({
			body: text(translate, 'chat.message_received.body'),
			open: `/chat/${payload.conversation_id}`,
			title: payload.sender_name,
		}),
	},
	id: 'chat.message_received',
	payload: z.object({
		conversation_id: z.string(),
		sender_name: z.string(),
	}),
	recipients: 'listed',
})

/** The WhatsApp reminder of an overdue invoice. */
export const invoiceOverdueWhatsApp = defineWhatsApp<{
	invoice_number: string
}>({
	components: (properties) => [
		{
			parameters: [
				{
					text: properties.invoice_number,
					type: 'text',
				},
			],
			type: 'body',
		},
	],
	id: 'billing.invoice_overdue',
	name: 'invoice_overdue',
})

/** An overdue invoice: mandatory — the preferences do not apply — to the team. */
export const invoiceOverdue = defineTopic({
	audience: 'console',
	category: 'billing',
	channels: {
		inApp: true,
		realtime: true,
		whatsapp: {
			template: invoiceOverdueWhatsApp,
		},
	},
	id: 'billing.invoice_overdue',
	mandatory: true,
	payload: z.object({
		invoice_number: z.string(),
	}),
	recipients: 'team',
})

/** A sign-in code, sent to an address or a number that may have no account. */
export const codeEmail = defineEmail({
	id: 'iam.code',
	properties: z.object({
		code: z.string().min(4),
	}),
	render: (_t, properties) => (
		<Html>
			<Text>{properties.code}</Text>
		</Html>
	),
	subject: () => 'Your code',
})

export const codeRequested = defineTopic({
	category: 'iam',
	channels: {
		email: {
			template: codeEmail,
		},
		whatsapp: {
			template: codeWhatsApp,
		},
	},
	id: 'iam.code_requested',
	mandatory: true,
	payload: z.object({
		code: z.string(),
	}),
	recipients: 'listed',
})

export const fixtureTopicList = [
	stayReceived,
	chatMessageReceived,
	invoiceOverdue,
	codeRequested,
]

export const ana: NotificationRecipient = {
	email: 'ana@acme.com',
	locale: 'pt-BR',
	phone: '+55 11 98765-4321',
	user_id: 'usr_ana',
}

export const bia: NotificationRecipient = {
	email: 'bia@acme.com',
	locale: 'en',
	phone: null,
	user_id: 'usr_bia',
}

export const carl: NotificationRecipient = {
	email: null,
	locale: 'en',
	phone: '5511912345678',
	user_id: 'usr_carl',
}

/** The directory of the fixtures: three people, an organization and a workspace. */
export const fixtureDirectory = {
	organizations: {
		org_1: [
			ana.user_id,
			bia.user_id,
		],
	},
	users: [
		ana,
		bia,
		carl,
	],
	workspaces: {
		wsp_1: [
			bia.user_id,
			carl.user_id,
			'usr_gone',
		],
	},
}
