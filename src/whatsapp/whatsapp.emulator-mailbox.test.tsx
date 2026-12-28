import { Test } from '@nestjs/testing'
import { PublisherTestingModule } from '@turystack/nestjs-events/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WHATSAPP_METADATA } from '@/notifications.constants.js'
import { NotificationsModule } from '@/notifications.module.js'
import {
	codeWhatsApp,
	FixtureRecipients,
	fixtureTopics,
} from '@/templates.fixture.js'

import { ChannelService } from '@/channel/channel.service.js'
import { MemoryWhatsAppTransport } from '@/whatsapp/transports/memory.transport.js'
import {
	EmulatorWhatsAppMailbox,
	isEmulatorEndpoint,
	resolveWhatsAppEmulator,
	toEmulatorMailboxInput,
	WHATSAPP_EMULATOR_DOMAIN,
	WHATSAPP_EMULATOR_HEADER,
	WHATSAPP_EMULATOR_SENDER,
	whatsAppEmulatorAddress,
} from '@/whatsapp/whatsapp.emulator-mailbox.js'
import { WhatsAppOutbox } from '@/whatsapp/whatsapp.outbox.js'

/** What the SES client of the mailbox was handed: one command per message. */
const sent = vi.hoisted(() => ({
	clients: [] as {
		config: Record<string, unknown>
		destroyed: boolean
	}[],
	fail: false,
	identities: [] as unknown[],
	/** How the next identity creation answers: created, already there, or down. */
	identity: 'created' as 'created' | 'exists' | 'down',
	inputs: [] as unknown[],
}))

vi.mock('@aws-sdk/client-sesv2', () => ({
	CreateEmailIdentityCommand: class {
		readonly identity = true

		constructor(readonly input: unknown) {}
	},
	SESv2Client: class {
		private readonly record: {
			config: Record<string, unknown>
			destroyed: boolean
		}

		constructor(config: Record<string, unknown>) {
			this.record = {
				config,
				destroyed: false,
			}
			sent.clients.push(this.record)
		}

		async send(command: { input: unknown; identity?: true }) {
			if (command.identity) {
				sent.identities.push(command.input)

				if (sent.identity === 'exists') {
					throw Object.assign(new Error('exists'), {
						name: 'AlreadyExistsException',
					})
				}

				if (sent.identity === 'down') {
					sent.identity = 'created'

					throw new Error('the emulator is starting')
				}

				return {}
			}

			if (sent.fail) {
				throw new Error('the emulator is down')
			}

			sent.inputs.push(command.input)

			return {
				MessageId: `ses-${sent.inputs.length}`,
			}
		}

		destroy() {
			this.record.destroyed = true
		}
	},
	SendEmailCommand: class {
		constructor(readonly input: unknown) {}
	},
}))

afterEach(() => {
	sent.clients.length = 0
	sent.inputs.length = 0
	sent.identities.length = 0
	sent.identity = 'created'
	sent.fail = false
	vi.unstubAllEnvs()
})

const captured = {
	components: [
		{
			parameters: [
				{
					text: '482913',
					type: 'text' as const,
				},
			],
			type: 'body' as const,
		},
	],
	language: 'pt_BR',
	locale: 'pt-BR',
	messageId: 'memory-1',
	metadata: {
		test_run: 'e2e-202612081200-1a2b3c4d',
	},
	name: 'sign_in_code',
	template: 'iam.code',
	to: '15550100123',
}

describe('the emulator a local inbox files on', () => {
	it('takes a local endpoint: this machine or a docker service', () => {
		expect(isEmulatorEndpoint('http://127.0.0.1:4566')).toBe(true)
		expect(isEmulatorEndpoint('http://localhost:4566')).toBe(true)
		expect(isEmulatorEndpoint('http://[::1]:4566')).toBe(true)
		expect(isEmulatorEndpoint('http://floci:4566')).toBe(true)
	})

	it('refuses AWS, credentials in the URL, another protocol and a non-URL', () => {
		expect(isEmulatorEndpoint('https://email.us-east-1.amazonaws.com')).toBe(
			false,
		)
		expect(isEmulatorEndpoint('http://user:pass@localhost:4566')).toBe(false)
		expect(isEmulatorEndpoint('ftp://localhost:4566')).toBe(false)
		expect(isEmulatorEndpoint('not a url')).toBe(false)
	})

	it('reads AWS_ENDPOINT_URL when unset, and only a local one', () => {
		expect(
			resolveWhatsAppEmulator(undefined, {
				AWS_ENDPOINT_URL: 'http://floci:4566',
			}),
		).toBe('http://floci:4566')
		expect(
			resolveWhatsAppEmulator(undefined, {
				AWS_ENDPOINT_URL: 'https://email.us-east-1.amazonaws.com',
			}),
		).toBeUndefined()
		expect(resolveWhatsAppEmulator(undefined, {})).toBeUndefined()
	})

	it('never files with false, even on an emulator', () => {
		expect(
			resolveWhatsAppEmulator(false, {
				AWS_ENDPOINT_URL: 'http://floci:4566',
			}),
		).toBeUndefined()
	})

	it('takes an endpoint passed in over the environment, and refuses one that is not local', () => {
		expect(
			resolveWhatsAppEmulator('http://127.0.0.1:38921', {
				AWS_ENDPOINT_URL: 'http://floci:4566',
			}),
		).toBe('http://127.0.0.1:38921')
		expect(() =>
			resolveWhatsAppEmulator('https://email.us-east-1.amazonaws.com', {}),
		).toThrow(/is not a local emulator/u)
	})
})

describe('a WhatsApp message filed on the emulator', () => {
	it('goes to the mailbox of its number, the kept message as its body', () => {
		const input = toEmulatorMailboxInput(captured)

		expect(whatsAppEmulatorAddress('15550100123')).toBe(
			`15550100123@${WHATSAPP_EMULATOR_DOMAIN}`,
		)
		expect(input.Destination.ToAddresses).toEqual([
			'15550100123@whatsapp.invalid',
		])
		expect(input.FromEmailAddress).toBe('local-inbox@whatsapp.invalid')
		expect(input.Content.Simple.Headers).toEqual([
			{
				Name: WHATSAPP_EMULATOR_HEADER,
				Value: 'memory-1',
			},
		])
		expect(input.Content.Simple.Subject.Data).toBe(
			'WhatsApp sign_in_code (pt_BR)',
		)
		expect(JSON.parse(input.Content.Simple.Body.Text.Data)).toEqual(captured)
	})

	it('is sent with the emulator keys to the emulator, never the machine credential chain', async () => {
		const mailbox = await EmulatorWhatsAppMailbox.create('http://floci:4566', {
			AWS_REGION: 'sa-east-1',
		})

		await mailbox.file(captured)
		mailbox.close()

		expect(sent.clients).toEqual([
			{
				config: {
					credentials: {
						accessKeyId: 'test',
						secretAccessKey: 'test',
					},
					endpoint: 'http://floci:4566',
					region: 'sa-east-1',
				},
				destroyed: true,
			},
		])
		expect(sent.inputs).toEqual([
			toEmulatorMailboxInput(captured),
		])
	})

	it('falls back to us-east-1 without a region', async () => {
		await EmulatorWhatsAppMailbox.create('http://floci:4566', {})

		expect(sent.clients[0]?.config.region).toBe('us-east-1')
	})
})

async function boot(whatsapp: Record<string, unknown> = {}) {
	const application = await Test.createTestingModule({
		imports: [
			PublisherTestingModule.register({
				project: 'acme',
			}),
			NotificationsModule.forRoot({
				recipients: FixtureRecipients,
				topics: fixtureTopics([
					codeWhatsApp,
				]),
				whatsapp,
			}),
		],
		providers: [
			{
				provide: WHATSAPP_METADATA,
				useValue: () => ({
					test_run: 'e2e-202612081200-1a2b3c4d',
				}),
			},
		],
	}).compile()

	await application.init()

	return application
}

async function sendCode(application: Awaited<ReturnType<typeof boot>>) {
	await application.get(ChannelService).send(
		codeWhatsApp,
		{
			code: '482913',
		},
		{
			identifier: 'otp-1',
			locale: 'pt-BR',
			to: '+1 201 555-0123',
		},
	)
}

describe('the sender of the emulator mailbox', () => {
	it('is verified on the emulator once, before the first message, never at boot', async () => {
		const mailbox = await EmulatorWhatsAppMailbox.create(
			'http://floci:4566',
			{},
		)

		expect(sent.identities).toEqual([])

		await mailbox.file(captured)
		await mailbox.file(captured)

		expect(sent.identities).toEqual([
			{
				EmailIdentity: WHATSAPP_EMULATOR_SENDER,
			},
		])
		expect(sent.inputs).toHaveLength(2)
	})

	it('takes an identity already there as verified', async () => {
		sent.identity = 'exists'

		const mailbox = await EmulatorWhatsAppMailbox.create(
			'http://floci:4566',
			{},
		)

		await mailbox.file(captured)

		expect(sent.inputs).toHaveLength(1)
	})

	it('fails the message when the emulator does not verify it, and tries again on the next', async () => {
		sent.identity = 'down'

		const mailbox = await EmulatorWhatsAppMailbox.create(
			'http://floci:4566',
			{},
		)

		await expect(mailbox.file(captured)).rejects.toThrow(
			'the emulator is starting',
		)
		await mailbox.file(captured)

		expect(sent.identities).toHaveLength(2)
		expect(sent.inputs).toHaveLength(1)
	})
})

describe('NotificationsModule with local delivery on an emulator', () => {
	it('files each message kept on the emulator of AWS_ENDPOINT_URL, and keeps it too', async () => {
		vi.stubEnv('AWS_ENDPOINT_URL', 'http://floci:4566')

		const application = await boot()

		await sendCode(application)

		const kept = application.get(WhatsAppOutbox).messagesTo('12015550123')

		expect(kept).toHaveLength(1)
		expect(sent.inputs).toEqual([
			toEmulatorMailboxInput(kept[0] as (typeof kept)[number]),
		])
		expect(kept[0]?.metadata).toEqual({
			test_run: 'e2e-202612081200-1a2b3c4d',
		})

		await application.close()

		expect(sent.clients[0]?.destroyed).toBe(true)
	})

	it('files on the emulator passed in', async () => {
		const application = await boot({
			emulator: 'http://127.0.0.1:38921',
		})

		await sendCode(application)

		expect(sent.clients[0]?.config.endpoint).toBe('http://127.0.0.1:38921')
		expect(sent.inputs).toHaveLength(1)
		await application.close()
	})

	it('fails the send when the emulator does not file it — the queue retries it', async () => {
		vi.stubEnv('AWS_ENDPOINT_URL', 'http://floci:4566')
		sent.fail = true

		const application = await boot()

		await expect(sendCode(application)).rejects.toMatchObject({
			code: 'notifications.transport_failed',
		})
		await application.close()
	})

	it('files nothing without an emulator, with false, with meta or with a transport passed in', async () => {
		vi.stubEnv('AWS_ENDPOINT_URL', '')

		const withoutEmulator = await boot()

		await sendCode(withoutEmulator)
		await withoutEmulator.close()

		vi.stubEnv('AWS_ENDPOINT_URL', 'http://floci:4566')

		const turnedOff = await boot({
			emulator: false,
		})

		await sendCode(turnedOff)
		await turnedOff.close()

		const meta = await boot({
			accessToken: 'token',
			delivery: 'meta',
			phoneNumberId: '1065',
		})

		await meta.close()

		const passedIn = await boot({
			transport: new MemoryWhatsAppTransport(),
		})

		await sendCode(passedIn)
		await passedIn.close()

		expect(sent.clients).toEqual([])
		expect(sent.inputs).toEqual([])
	})

	it('refuses at boot an emulator that is not local', async () => {
		await expect(
			boot({
				emulator: 'https://email.us-east-1.amazonaws.com',
			}),
		).rejects.toThrow(/is not a local emulator/u)
	})
})
