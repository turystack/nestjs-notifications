import {
	Body,
	Button,
	Container,
	Head,
	Heading,
	Hr,
	Html,
	Preview,
	Text,
} from 'react-email'

import type { InviteProperties } from './templates.fixture.js'

import { defineEmail, type EmailTemplate } from '@/email/email.define.js'

/**
 * The invite the showcase previews: the fixture's messages in a styled
 * react-email layout. `example.test.tsx` renders it through `ChannelService`
 * into `example/invite.<locale>.html`, which the showcase copies with
 * `pnpm examples:write` — the page shows what the lib renders, never a mock.
 */
// Annotated: inferred, the type names whichever copy of zod the program
// loaded first — not portable once another test imports nestjs-events.
export const inviteExampleEmail: EmailTemplate<InviteProperties> =
	defineEmail<InviteProperties>({
		id: 'iam.invite',
		render: (t, properties, { locale }) => {
			const subject = t('iam.emails.invite.subject', {
				orgName: properties.orgName,
			})

			return (
				<Html
					dir="ltr"
					lang={locale}
				>
					<Head />
					<Preview>{subject}</Preview>
					<Body
						dir="ltr"
						lang={locale}
						style={{
							backgroundColor: '#f4f4f5',
							fontFamily: 'Helvetica, Arial, sans-serif',
							margin: 0,
							padding: '32px 0',
						}}
					>
						<Container
							style={{
								backgroundColor: '#ffffff',
								borderRadius: 12,
								margin: '0 auto',
								maxWidth: 480,
								padding: 32,
							}}
						>
							<Heading
								style={{
									color: '#18181b',
									fontSize: 22,
									margin: '0 0 16px',
								}}
							>
								{subject}
							</Heading>
							<Text
								style={{
									color: '#3f3f46',
									fontSize: 15,
									lineHeight: '24px',
								}}
							>
								{t('iam.emails.invite.body', {
									inviter: properties.inviterName,
								})}
							</Text>
							<Button
								href={properties.url}
								style={{
									backgroundColor: '#18181b',
									borderRadius: 8,
									color: '#ffffff',
									fontSize: 14,
									fontWeight: 600,
									padding: '12px 20px',
								}}
							>
								{t('iam.emails.invite.cta')}
							</Button>
							<Hr
								style={{
									borderColor: '#e4e4e7',
									margin: '28px 0 16px',
								}}
							/>
							<Text
								style={{
									color: '#71717a',
									fontSize: 12,
									lineHeight: '18px',
									margin: 0,
								}}
							>
								{t('iam.emails.invite.footer')}
							</Text>
						</Container>
					</Body>
				</Html>
			)
		},
		subject: (t, properties) =>
			t('iam.emails.invite.subject', {
				orgName: properties.orgName,
			}),
	})

/** The properties every example locale is rendered with. */
export const inviteExampleProperties: InviteProperties = {
	inviterName: 'Ana Souza',
	orgName: 'Acme Labs',
	url: 'https://app.acme.com/invite/abc',
}

/** The locales the showcase previews, each rendered to its own file. */
export const exampleLocales = [
	'en',
	'pt-BR',
] as const
