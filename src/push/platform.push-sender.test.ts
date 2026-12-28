import { generateKeyPairSync } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { ApnsPushSender } from '@/push/apns.push-sender.js'
import { FcmPushSender } from '@/push/fcm.push-sender.js'
import {
	createPushSender,
	PlatformPushSender,
} from '@/push/platform.push-sender.js'
import type {
	NotificationPushMessage,
	NotificationPushPlatform,
} from '@/push/push.types.js'

function message(platform: NotificationPushPlatform): NotificationPushMessage {
	return {
		body: 'b',
		device: {
			audience: 'member',
			created_at: new Date(0),
			invalidated_at: null,
			platform,
			push_device_id: 'npd_1',
			revoked_at: null,
			session_id: null,
			token: 't',
			user_id: 'usr_1',
		},
		notification_id: null,
		open: null,
		title: 't',
		topic: 'chat.message_received',
	}
}

const ecKey = generateKeyPairSync('ec', {
	namedCurve: 'prime256v1',
})
	.privateKey.export({
		format: 'pem',
		type: 'pkcs8',
	})
	.toString()
const rsaKey = generateKeyPairSync('rsa', {
	modulusLength: 2048,
})
	.privateKey.export({
		format: 'pem',
		type: 'pkcs8',
	})
	.toString()

describe('PlatformPushSender', () => {
	it('sends each push through the sender of its device’s platform', async () => {
		const apns = {
			close: vi.fn(),
			name: 'apns',
			send: vi.fn(async () => ({
				outcome: 'sent' as const,
				provider_message_id: 'apns-1',
			})),
		}
		const fcm = {
			name: 'fcm',
			send: vi.fn(async () => ({
				outcome: 'sent' as const,
				provider_message_id: 'fcm-1',
			})),
		}
		const sender = new PlatformPushSender({
			apns,
			fcm,
		})

		expect(await sender.send(message('apns'))).toMatchObject({
			provider_message_id: 'apns-1',
		})
		expect(await sender.send(message('fcm'))).toMatchObject({
			provider_message_id: 'fcm-1',
		})
		sender.close()
		expect(apns.close).toHaveBeenCalledTimes(1)
		expect(sender.name).toBe('platform')
	})

	it('fails a platform without a sender, so the delivery is retried', async () => {
		const sender = new PlatformPushSender({})

		await expect(sender.send(message('apns'))).rejects.toMatchObject({
			name: 'not_configured',
			provider: 'apns',
		})
	})
})

describe('createPushSender', () => {
	it('keeps the local outbox for local delivery, and by default', () => {
		expect(createPushSender(undefined)).toBeUndefined()
		expect(
			createPushSender({
				apns: {
					bundleIds: {
						member: 'b',
					},
					keyId: 'K',
					privateKey: ecKey,
					teamId: 'T',
				},
				delivery: 'local',
			}),
		).toBeUndefined()
	})

	it('builds APNs and FCM for live delivery, each when its key is set', () => {
		const both = createPushSender({
			apns: {
				bundleIds: {
					member: 'b',
				},
				keyId: 'K',
				privateKey: ecKey,
				teamId: 'T',
			},
			delivery: 'live',
			fcm: {
				serviceAccount: {
					client_email: 'e@x.iam.gserviceaccount.com',
					private_key: rsaKey,
					project_id: 'p',
				},
			},
		}) as unknown as {
			_senders: Record<string, unknown>
		}

		expect(both._senders.apns).toBeInstanceOf(ApnsPushSender)
		expect(both._senders.fcm).toBeInstanceOf(FcmPushSender)
	})

	it('fails the boot on live without a provider, and on an unknown delivery', () => {
		expect(() =>
			createPushSender({
				delivery: 'live',
			}),
		).toThrow(/PUSH_DELIVERY=live needs APNs/)
		expect(() =>
			createPushSender({
				delivery: 'apns' as never,
			}),
		).toThrow(/neither local nor live/)
	})
})
