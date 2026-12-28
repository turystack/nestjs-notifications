import { describe, expect, it } from 'vitest'

import { MemoryWhatsAppTransport } from '@/whatsapp/transports/memory.transport.js'
import type { WhatsAppMessage } from '@/whatsapp/whatsapp.types.js'

const message: WhatsAppMessage = {
	components: [],
	language: 'pt_BR',
	locale: 'pt-BR',
	metadata: {},
	name: 'sign_in_code',
	template: 'iam.code',
	to: '5511987654321',
}

describe('MemoryWhatsAppTransport', () => {
	it('forgets the oldest message past its limit, never reusing an id', async () => {
		const transport = new MemoryWhatsAppTransport({
			limit: 2,
		})

		await transport.send(message)
		await transport.send(message)

		expect(await transport.send(message)).toEqual({
			messageId: 'memory-3',
		})
		expect(transport.sent.map((sent) => sent.messageId)).toEqual([
			'memory-2',
			'memory-3',
		])

		transport.clear()

		expect(transport.sent).toEqual([])
		expect(await transport.send(message)).toEqual({
			messageId: 'memory-4',
		})
	})

	it('hands each kept message to its listeners before the send resolves, until they stop', async () => {
		const transport = new MemoryWhatsAppTransport()
		const heard: string[] = []
		const stop = transport.subscribe(async (captured) => {
			await Promise.resolve()
			heard.push(captured.messageId)
		})

		await transport.send(message)
		expect(heard).toEqual([
			'memory-1',
		])

		stop()
		await transport.send(message)
		expect(heard).toHaveLength(1)
	})

	it('fails the send when a listener throws', async () => {
		const transport = new MemoryWhatsAppTransport()

		transport.subscribe(() => {
			throw new Error('listener failed')
		})

		await expect(transport.send(message)).rejects.toThrow('listener failed')
	})

	it.each([
		0,
		-1,
		1.5,
		Number.NaN,
	])('refuses a limit of %s', (limit) => {
		expect(
			() =>
				new MemoryWhatsAppTransport({
					limit,
				}),
		).toThrow('limit must be a positive integer when set')
	})
})
