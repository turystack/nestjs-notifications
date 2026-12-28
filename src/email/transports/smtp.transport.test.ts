import { createServer, type Server, type Socket } from 'node:net'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { NotificationTransportError } from '@/notifications.errors.js'
import { fixtureTranslator, inviteEmail } from '@/templates.fixture.js'
import { createNotificationsTestingModule } from '@/testing.js'

import { SmtpTransport, toSmtpMail } from '@/email/transports/smtp.transport.js'

type Received = {
	data: string
	from: string
	to: string[]
}

/**
 * Just enough SMTP (RFC 5321) for nodemailer to deliver a message: greeting,
 * EHLO without STARTTLS, MAIL, RCPT, DATA with dot-unstuffing, QUIT. Stands
 * in for Mailpit without Docker.
 */
function fakeSmtpServer(): Promise<{
	close(): Promise<void>
	port: number
	received: Received[]
}> {
	const received: Received[] = []

	const handle = (socket: Socket) => {
		let buffer = ''
		let current: Received = {
			data: '',
			from: '',
			to: [],
		}
		let inData = false
		const reply = (line: string) => socket.write(`${line}\r\n`)

		reply('220 fake.local ESMTP')

		socket.on('data', (chunk) => {
			buffer += chunk.toString('utf8')

			let index = buffer.indexOf('\r\n')

			while (index !== -1) {
				const line = buffer.slice(0, index)

				buffer = buffer.slice(index + 2)
				index = buffer.indexOf('\r\n')

				if (inData) {
					if (line === '.') {
						inData = false
						received.push(current)
						current = {
							data: '',
							from: '',
							to: [],
						}
						reply('250 OK queued')
					} else {
						const dotStuffed = line.startsWith('..')

						current.data += `${dotStuffed ? line.slice(1) : line}\r\n`
					}
					continue
				}

				const command = line.slice(0, 4).toUpperCase()

				if (command === 'EHLO') {
					reply('250-fake.local')
					reply('250 8BITMIME')
				} else if (command === 'HELO' || command === 'NOOP') {
					reply('250 OK')
				} else if (command === 'MAIL') {
					current.from = line.replace(/^MAIL FROM:<([^>]*)>.*$/i, '$1')
					reply('250 OK')
				} else if (command === 'RCPT') {
					current.to.push(line.replace(/^RCPT TO:<([^>]*)>.*$/i, '$1'))
					reply('250 OK')
				} else if (command === 'DATA') {
					inData = true
					reply('354 End data with <CR><LF>.<CR><LF>')
				} else if (command === 'RSET') {
					reply('250 OK')
				} else if (command === 'QUIT') {
					reply('221 Bye')
					socket.end()
				} else {
					reply('502 Not implemented')
				}
			}
		})
	}

	const server: Server = createServer(handle)

	return new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => {
			const address = server.address()

			resolve({
				close: () =>
					new Promise((done) => {
						server.close(() => done())
					}),
				port: typeof address === 'object' && address ? address.port : 0,
				received,
			})
		})
	})
}

/** Joins quoted-printable soft line breaks so a phrase can be searched. */
const unfold = (raw: string) => raw.replace(/=\r\n/g, '')

describe('SmtpTransport against a fake SMTP server', () => {
	let server: Awaited<ReturnType<typeof fakeSmtpServer>>

	beforeAll(async () => {
		server = await fakeSmtpServer()
	})

	afterAll(async () => {
		await server.close()
	})

	it('delivers a rendered email: envelope, subject, HTML and text parts', async () => {
		const transport = await SmtpTransport.create({
			host: '127.0.0.1',
			port: server.port,
			secure: false,
		})
		const email = createNotificationsTestingModule({
			from: 'Acme <no-reply@acme.com>',
			templates: [
				inviteEmail,
			],
			translator: fixtureTranslator,
			transport,
		})

		const sent = await email.channels.send(
			inviteEmail,
			{
				inviterName: 'Ana',
				orgName: 'Acme',
				url: 'https://app.acme.com/invite/1',
			},
			{
				cc: 'cc@acme.com',
				identifier: 'fact-1',
				locale: 'en',
				to: 'bia@acme.com',
			},
		)

		transport.close()

		expect(sent.messageId).toMatch(/^<.+@acme\.com>$/)

		const [message] = server.received
		const raw = unfold(message?.data ?? '')

		expect(message?.from).toBe('no-reply@acme.com')
		expect(message?.to).toEqual([
			'bia@acme.com',
			'cc@acme.com',
		])
		expect(raw).toMatch(/^Subject: Invitation to Acme$/m)
		expect(raw).toMatch(/^From: Acme <no-reply@acme\.com>$/m)
		expect(raw).toMatch(/^Cc: cc@acme\.com$/m)
		expect(raw).toContain('Content-Type: text/plain')
		expect(raw).toContain('Content-Type: text/html')
		expect(raw).toContain('Ana invited you to the team.')
		expect(raw).toContain(`Message-ID: ${sent.messageId}`)
	})

	it('fails with notifications.transport_failed and the socket code when nothing listens', async () => {
		const closed = await fakeSmtpServer()
		const port = closed.port

		await closed.close()

		const transport = await SmtpTransport.create({
			url: `smtp://127.0.0.1:${port}`,
		})
		const email = createNotificationsTestingModule({
			templates: [
				inviteEmail,
			],
			translator: fixtureTranslator,
			transport,
		})

		const error = await email.channels
			.send(
				inviteEmail,
				{
					inviterName: 'Ana',
					orgName: 'Acme',
					url: 'https://app.acme.com',
				},
				{
					identifier: 'fact-1',
					locale: 'en',
					to: 'bia@acme.com',
				},
			)
			.catch((caught: unknown) => caught)

		expect(error).toBeInstanceOf(NotificationTransportError)
		expect((error as NotificationTransportError).transport).toBe('smtp')
		expect((error as NotificationTransportError).cause).toMatch(/^E[A-Z]+$/)
	})
})

describe('toSmtpMail', () => {
	it('omits empty address lists', () => {
		expect(
			toSmtpMail({
				bcc: [],
				cc: [],
				from: 'a@acme.com',
				headers: {},
				html: '<p>x</p>',
				locale: 'en',
				replyTo: [],
				subject: 's',
				template: 'iam.invite',
				text: 'x',
				to: [
					'b@acme.com',
				],
			}),
		).toEqual({
			from: 'a@acme.com',
			html: '<p>x</p>',
			subject: 's',
			text: 'x',
			to: [
				'b@acme.com',
			],
		})
	})

	it('keeps bcc, reply-to and the extra headers', () => {
		expect(
			toSmtpMail({
				bcc: [
					'audit@acme.com',
				],
				cc: [],
				from: 'a@acme.com',
				headers: {
					'X-Entity-Ref-ID': 'ref-1',
				},
				html: '',
				locale: 'en',
				replyTo: [
					'support@acme.com',
				],
				subject: 's',
				template: 'iam.invite',
				text: '',
				to: [
					'b@acme.com',
				],
			}),
		).toMatchObject({
			bcc: [
				'audit@acme.com',
			],
			headers: {
				'X-Entity-Ref-ID': 'ref-1',
			},
			replyTo: [
				'support@acme.com',
			],
		})
	})
})
