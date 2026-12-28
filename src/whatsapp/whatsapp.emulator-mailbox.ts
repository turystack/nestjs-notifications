import type { CapturedWhatsApp } from '@/whatsapp/transports/memory.transport.js'

/**
 * The domain of the mailbox a WhatsApp number has on the local emulator's
 * SES: `<digits>@whatsapp.invalid`. `.invalid` (RFC 2606) never resolves, so
 * nothing filed there can reach a person.
 */
export const WHATSAPP_EMULATOR_DOMAIN = 'whatsapp.invalid'

/**
 * The header a message filed on the emulator carries its local inbox id in
 * (`memory-<n>`): it marks the message as a WhatsApp one, and its body is
 * the message as the local inbox kept it, JSON.
 */
export const WHATSAPP_EMULATOR_HEADER = 'X-Turystack-WhatsApp'

/** The sender every message is filed from: an identity the mailbox verifies on the emulator. */
export const WHATSAPP_EMULATOR_SENDER = `local-inbox@${WHATSAPP_EMULATOR_DOMAIN}`

/** The keys of the local emulator — never an account's. */
const EMULATOR_CREDENTIALS = {
	accessKeyId: 'test',
	secretAccessKey: 'test',
} as const

/** The region the emulator files into when the process names none. */
const EMULATOR_REGION = 'us-east-1'

/** `5511987654321@whatsapp.invalid`: the emulator mailbox of a number (digits). */
export function whatsAppEmulatorAddress(to: string): string {
	return `${to}@${WHATSAPP_EMULATOR_DOMAIN}`
}

/** A host on this machine, or a docker service name (one label, no dot). */
function isLocalHost(hostname: string): boolean {
	const host = hostname.replace(/^\[|\]$/gu, '').toLowerCase()

	return (
		host === 'localhost' ||
		host === '::1' ||
		/^127(?:\.\d{1,3}){3}$/u.test(host) ||
		/^[a-z0-9-]+$/u.test(host)
	)
}

/** Whether an endpoint is a local emulator's: http(s), no credentials, a local host. */
export function isEmulatorEndpoint(endpoint: string): boolean {
	let url: URL

	try {
		url = new URL(endpoint)
	} catch {
		return false
	}

	return (
		(url.protocol === 'http:' || url.protocol === 'https:') &&
		url.username === '' &&
		url.password === '' &&
		isLocalHost(url.hostname)
	)
}

/**
 * The emulator a process with local delivery files its WhatsApp messages
 * on, or undefined:
 *
 * - `false` — none;
 * - an endpoint — that one, refused at boot unless it is this machine or a
 *   docker service (never AWS);
 * - unset — `AWS_ENDPOINT_URL` when it names a local emulator, the variable
 *   the AWS SDK of the e-mail worker sends through; anything else (unset, an
 *   AWS endpoint) files nothing.
 *
 * @throws {Error} on an `emulator` that is not a local endpoint.
 */
export function resolveWhatsAppEmulator(
	emulator: string | false | undefined,
	environment: NodeJS.ProcessEnv = process.env,
): string | undefined {
	if (emulator === false) {
		return undefined
	}

	if (emulator !== undefined) {
		if (!isEmulatorEndpoint(emulator)) {
			throw new Error(
				`[NotificationsModule] whatsapp.emulator ${emulator} is not a local emulator — http(s)://<this machine or a docker service>:<port>, never AWS`,
			)
		}

		return emulator
	}

	const fromEnvironment = environment.AWS_ENDPOINT_URL

	return fromEnvironment && isEmulatorEndpoint(fromEnvironment)
		? fromEnvironment
		: undefined
}

/** The SESv2 `SendEmail` input that files one WhatsApp message on the emulator. */
export type EmulatorMailboxInput = {
	Content: {
		Simple: {
			Body: {
				Text: {
					Charset: 'UTF-8'
					Data: string
				}
			}
			Headers: {
				Name: string
				Value: string
			}[]
			Subject: {
				Charset: 'UTF-8'
				Data: string
			}
		}
	}
	Destination: {
		ToAddresses: string[]
	}
	FromEmailAddress: string
}

/**
 * The message as the emulator files it: to the number's mailbox, the
 * message as the local inbox kept it — `template`, `name`, `language`,
 * `locale`, `components`, `to`, `metadata`, `messageId` — as the JSON body,
 * and its id in {@link WHATSAPP_EMULATOR_HEADER}.
 */
export function toEmulatorMailboxInput(
	message: CapturedWhatsApp,
): EmulatorMailboxInput {
	return {
		Content: {
			Simple: {
				Body: {
					Text: {
						Charset: 'UTF-8',
						Data: JSON.stringify(message),
					},
				},
				Headers: [
					{
						Name: WHATSAPP_EMULATOR_HEADER,
						Value: message.messageId,
					},
				],
				Subject: {
					Charset: 'UTF-8',
					Data: `WhatsApp ${message.name} (${message.language})`,
				},
			},
		},
		Destination: {
			ToAddresses: [
				whatsAppEmulatorAddress(message.to),
			],
		},
		FromEmailAddress: WHATSAPP_EMULATOR_SENDER,
	}
}

/** The part of an SESv2 client the mailbox calls. */
export type EmulatorSesClient = {
	send(command: unknown): Promise<unknown>
	destroy?(): void
}

/** The SESv2 commands the mailbox sends, built from their input. */
export type EmulatorSesCommands = {
	createIdentity(input: { EmailIdentity: string }): unknown
	sendEmail(input: EmulatorMailboxInput): unknown
}

/** Whether SES answered that the identity exists already. */
function isAlreadyThere(error: unknown): boolean {
	const name = (
		error as {
			name?: unknown
		} | null
	)?.name

	return name === 'AlreadyExistsException'
}

/**
 * The local inbox of WhatsApp, filed on the local AWS emulator's SES (Floci,
 * LocalStack) — where the e-mail worker delivers too. With
 * `WHATSAPP_DELIVERY=local` a worker keeps each message in its own memory;
 * filed here, the message is read where every e-mail of the machine is
 * (`GET /_aws/ses`): by a developer, and by the test inbox of
 * `@turystack/nestjs-testing`, which answers a run's WhatsApp messages from
 * there as it answers its e-mails. Meta is still never called, and the
 * emulator never delivers anything.
 *
 * The emulator's SES sends only from a verified identity, as SES does: the
 * first message verifies {@link WHATSAPP_EMULATOR_SENDER} there (an address
 * identity verifies at once on an emulator), once per process — never at
 * boot, so a process that only publishes never calls the emulator.
 */
export class EmulatorWhatsAppMailbox {
	private _identity: Promise<void> | undefined

	constructor(
		private readonly _client: EmulatorSesClient,
		private readonly _commands: EmulatorSesCommands,
		/** The emulator's endpoint, for the logs. */
		readonly endpoint: string,
	) {}

	/**
	 * Imports `@aws-sdk/client-sesv2` (the e-mail channel's optional peer) and
	 * builds a client of the emulator, with the emulator's keys — never the
	 * machine's credential chain — at boot: a missing package fails the boot.
	 */
	static async create(
		endpoint: string,
		environment: NodeJS.ProcessEnv = process.env,
	): Promise<EmulatorWhatsAppMailbox> {
		let library: typeof import('@aws-sdk/client-sesv2')

		try {
			library = await import('@aws-sdk/client-sesv2')
		} catch (error) {
			throw new Error(
				`[NotificationsModule] the local WhatsApp inbox files each message on the emulator at ${endpoint} through @aws-sdk/client-sesv2, which is not installed — add it, or set whatsapp.emulator: false`,
				{
					cause: error,
				},
			)
		}

		const client = new library.SESv2Client({
			credentials: {
				...EMULATOR_CREDENTIALS,
			},
			endpoint,
			region: environment.AWS_REGION || EMULATOR_REGION,
		})

		return new EmulatorWhatsAppMailbox(
			client,
			{
				createIdentity: (input) =>
					new library.CreateEmailIdentityCommand(input),
				sendEmail: (input) => new library.SendEmailCommand(input),
			},
			endpoint,
		)
	}

	/** Files one message the local inbox kept; a failure fails the send. */
	async file(message: CapturedWhatsApp): Promise<void> {
		await this._verifiedSender()
		await this._client.send(
			this._commands.sendEmail(toEmulatorMailboxInput(message)),
		)
	}

	/** The sender verified on the emulator, once; a failure is tried again on the next message. */
	private _verifiedSender(): Promise<void> {
		this._identity ??= this._client
			.send(
				this._commands.createIdentity({
					EmailIdentity: WHATSAPP_EMULATOR_SENDER,
				}),
			)
			.then(
				() => undefined,
				(error: unknown) => {
					if (isAlreadyThere(error)) {
						return
					}

					this._identity = undefined

					throw error
				},
			)

		return this._identity
	}

	close(): void {
		this._client.destroy?.()
	}
}
