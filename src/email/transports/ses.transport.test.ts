import { SendEmailCommand } from '@aws-sdk/client-sesv2'
import { describe, expect, it, vi } from 'vitest'

import type { EmailMessage } from '@/email/email.types.js'
import { SesTransport, toSesInput } from '@/email/transports/ses.transport.js'
import { transportErrorCode } from '@/email/transports/transport.interface.js'

const message: EmailMessage = {
	bcc: [],
	cc: [],
	from: 'Acme <no-reply@acme.com>',
	headers: {},
	html: '<p>Olá</p>',
	locale: 'pt-BR',
	replyTo: [],
	subject: 'Convite para Acme',
	template: 'iam.invite',
	text: 'Olá',
	to: [
		'bia@acme.com',
	],
}

describe('toSesInput', () => {
	it('maps a message to SendEmail simple content, UTF-8, without empty lists', () => {
		expect(toSesInput(message)).toEqual({
			Content: {
				Simple: {
					Body: {
						Html: {
							Charset: 'UTF-8',
							Data: '<p>Olá</p>',
						},
						Text: {
							Charset: 'UTF-8',
							Data: 'Olá',
						},
					},
					Subject: {
						Charset: 'UTF-8',
						Data: 'Convite para Acme',
					},
				},
			},
			Destination: {
				ToAddresses: [
					'bia@acme.com',
				],
			},
			FromEmailAddress: 'Acme <no-reply@acme.com>',
		})
	})

	it('sends the extra headers as SES message headers', () => {
		expect(
			toSesInput({
				...message,
				headers: {
					'X-Entity-Ref-ID': 'ref-1',
				},
			}).Content.Simple.Headers,
		).toEqual([
			{
				Name: 'X-Entity-Ref-ID',
				Value: 'ref-1',
			},
		])
	})

	it('adds cc, bcc, reply-to and the configuration set when present', () => {
		const input = toSesInput(
			{
				...message,
				bcc: [
					'audit@acme.com',
				],
				cc: [
					'cc@acme.com',
				],
				replyTo: [
					'support@acme.com',
				],
			},
			'transactional',
		)

		expect(input).toMatchObject({
			ConfigurationSetName: 'transactional',
			Destination: {
				BccAddresses: [
					'audit@acme.com',
				],
				CcAddresses: [
					'cc@acme.com',
				],
			},
			ReplyToAddresses: [
				'support@acme.com',
			],
		})
	})
})

describe('SesTransport', () => {
	it('sends a real SendEmailCommand through the given client', async () => {
		const send = vi.fn(async () => ({
			MessageId: 'ses-1',
		}))
		const transport = await SesTransport.create({
			client: {
				send,
			},
		})

		await expect(transport.send(message)).resolves.toEqual({
			messageId: 'ses-1',
		})

		const [command] = send.mock.calls[0] as unknown as [
			SendEmailCommand,
		]

		expect(command).toBeInstanceOf(SendEmailCommand)
		expect(command.input).toEqual(toSesInput(message))
	})

	it('builds its own SESv2 client from region and credentials', async () => {
		const transport = await SesTransport.create({
			credentials: {
				accessKeyId: 'AKIA',
				secretAccessKey: 'secret',
			},
			region: 'us-east-1',
		})
		const client = (
			transport as unknown as {
				_sesClient: {
					config: {
						region: () => Promise<string>
					}
				}
			}
		)._sesClient

		await expect(client.config.region()).resolves.toBe('us-east-1')
	})

	it('destroys a client it built, never one passed in', async () => {
		const destroy = vi.fn()
		const passed = await SesTransport.create({
			client: {
				destroy,
				send: async () => ({}),
			},
		})

		passed.close()
		expect(destroy).not.toHaveBeenCalled()

		const built = await SesTransport.create({
			region: 'us-east-1',
		})
		const client = (
			built as unknown as {
				_sesClient: {
					destroy: () => void
				}
			}
		)._sesClient
		const spy = vi.spyOn(client, 'destroy')

		built.close()
		expect(spy).toHaveBeenCalledOnce()
	})

	it('returns no messageId when SES gives none', async () => {
		const transport = new SesTransport(
			{
				send: async () => ({}),
			},
			(input) => input,
		)

		await expect(transport.send(message)).resolves.toEqual({})
	})
})

describe('transportErrorCode', () => {
	it.each([
		[
			Object.assign(new Error('x'), {
				code: 'ECONNECTION',
			}),
			'ECONNECTION',
		],
		[
			Object.assign(new Error('x'), {
				name: 'MessageRejected',
			}),
			'MessageRejected',
		],
		[
			new Error('plain'),
			undefined,
		],
		[
			'string',
			undefined,
		],
		[
			null,
			undefined,
		],
	])('%o → %s', (error, code) => {
		expect(transportErrorCode(error)).toBe(code)
	})
})
