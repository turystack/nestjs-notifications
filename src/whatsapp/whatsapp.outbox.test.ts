import { describe, expect, it, vi } from 'vitest'

import type { NotificationsRuntime } from '@/notifications.runtime.js'

import { MemoryWhatsAppTransport } from '@/whatsapp/transports/memory.transport.js'
import { WhatsAppOutbox } from '@/whatsapp/whatsapp.outbox.js'
import type { WhatsAppMessage } from '@/whatsapp/whatsapp.types.js'

function runtimeOn(transport: unknown): NotificationsRuntime {
	return {
		whatsapp: {
			transport,
		},
	} as unknown as NotificationsRuntime
}

const message: WhatsAppMessage = {
	components: [],
	language: 'pt_BR',
	locale: 'pt-BR',
	metadata: {},
	name: 'sign_in_code',
	template: 'iam.code',
	to: '5511987654321',
}

describe('WhatsAppOutbox', () => {
	it('reads the local inbox: by number, subscribed, cleared', async () => {
		const transport = new MemoryWhatsAppTransport()
		const outbox = new WhatsAppOutbox(runtimeOn(transport))
		const listener = vi.fn()
		const stop = outbox.subscribe(listener)

		await transport.send(message)
		stop()
		await transport.send({
			...message,
			to: '5511900000000',
		})

		expect(outbox.isInMemory).toBe(true)
		expect(outbox.messagesTo('+55 (11) 98765-4321')).toHaveLength(1)
		expect(outbox.messagesTo('not a number')).toEqual([])
		expect(listener).toHaveBeenCalledOnce()

		outbox.clear()

		expect(outbox.messages()).toEqual([])
	})

	it('holds nothing when the app sends to Meta', () => {
		const outbox = new WhatsAppOutbox(
			runtimeOn({
				name: 'meta',
				send: async () => ({}),
			}),
		)
		const listener = vi.fn()

		expect(outbox.isInMemory).toBe(false)
		expect(outbox.messages()).toEqual([])
		outbox.subscribe(listener)()
		outbox.clear()
		expect(listener).not.toHaveBeenCalled()
	})
})
