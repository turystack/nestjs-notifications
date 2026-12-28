import { Global, Injectable, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { PublisherService } from '@turystack/nestjs-events/publisher'
import { PublisherTestingModule } from '@turystack/nestjs-events/testing'
import type { I18nTranslator } from '@turystack/nestjs-i18n'
import { LoggerService } from '@turystack/nestjs-logger'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { NotificationService } from '@/notification.service.js'
import {
	NOTIFICATION_DELIVERY_STORE,
	NOTIFICATION_INBOX_STORE,
	NOTIFICATION_PREFERENCE_STORE,
	NOTIFICATION_PUSH_DEVICE_STORE,
	NOTIFICATION_PUSH_SENDER,
	NOTIFICATION_REALTIME_PUBLISHER,
} from '@/notifications.constants.js'
import {
	ana,
	codeRequested,
	fixtureDirectory,
	fixtureTopicList,
	stayReceived,
} from '@/notifications.fixture.js'
import { NotificationsModule } from '@/notifications.module.js'
import type { NotificationI18n } from '@/notifications.types.js'
import { keyTranslator } from '@/testing.js'

import { MemoryNotificationDeliveryStore } from '@/delivery/memory.delivery.store.js'
import { EmailOutbox } from '@/email/email.outbox.js'
import { MemoryEmailTransport } from '@/email/transports/memory.transport.js'
import { MemoryNotificationInboxStore } from '@/inbox/memory.inbox.store.js'
import { MemoryNotificationPreferenceStore } from '@/preference/memory.preference.store.js'
import { MemoryNotificationPushDeviceStore } from '@/push/memory.push-device.store.js'
import { MemoryNotificationPushSender } from '@/push/memory.push-sender.js'
import { MemoryNotificationRealtimePublisher } from '@/realtime/memory.realtime.publisher.js'
import { MemoryNotificationRecipients } from '@/recipients/memory.recipients.js'
import { WhatsAppOutbox } from '@/whatsapp/whatsapp.outbox.js'

@Injectable()
class FixtureI18n implements NotificationI18n {
	resolve(locale?: string | null): string {
		return locale ?? 'en'
	}

	async get(): Promise<I18nTranslator> {
		return keyTranslator()
	}
}

/** The app's adapter over its directory — a provider of its own module. */
@Injectable()
class DirectoryRecipients extends MemoryNotificationRecipients {
	constructor() {
		super(fixtureDirectory)
	}
}

@Global()
@Module({
	exports: [
		DirectoryRecipients,
		FixtureI18n,
	],
	providers: [
		DirectoryRecipients,
		FixtureI18n,
	],
})
class AppModule {}

/** What `/postgresql`, `/push` and `/realtime` will provide: one per token. */
function storesModule() {
	const stores = {
		deliveries: new MemoryNotificationDeliveryStore(),
		inbox: new MemoryNotificationInboxStore(),
		preferences: new MemoryNotificationPreferenceStore(),
		pushDevices: new MemoryNotificationPushDeviceStore(),
		pushSender: new MemoryNotificationPushSender(),
		realtime: new MemoryNotificationRealtimePublisher(),
	}

	@Global()
	@Module({
		exports: [
			NOTIFICATION_DELIVERY_STORE,
			NOTIFICATION_INBOX_STORE,
			NOTIFICATION_PREFERENCE_STORE,
			NOTIFICATION_PUSH_DEVICE_STORE,
			NOTIFICATION_PUSH_SENDER,
			NOTIFICATION_REALTIME_PUBLISHER,
		],
		providers: [
			{
				provide: NOTIFICATION_DELIVERY_STORE,
				useValue: stores.deliveries,
			},
			{
				provide: NOTIFICATION_INBOX_STORE,
				useValue: stores.inbox,
			},
			{
				provide: NOTIFICATION_PREFERENCE_STORE,
				useValue: stores.preferences,
			},
			{
				provide: NOTIFICATION_PUSH_DEVICE_STORE,
				useValue: stores.pushDevices,
			},
			{
				provide: NOTIFICATION_PUSH_SENDER,
				useValue: stores.pushSender,
			},
			{
				provide: NOTIFICATION_REALTIME_PUBLISHER,
				useValue: stores.realtime,
			},
		],
	})
	class StoresModule {}

	return {
		module: StoresModule,
		stores,
	}
}

async function boot(extra: unknown[] = []) {
	const transport = new MemoryEmailTransport()
	const application = await Test.createTestingModule({
		imports: [
			PublisherTestingModule.register({
				project: 'acme',
			}),
			AppModule,
			...(extra as never[]),
			NotificationsModule.forRoot({
				email: {
					from: 'Acme <no-reply@acme.com>',
					transport: {
						custom: transport,
					},
				},
				i18n: FixtureI18n,
				recipients: DirectoryRecipients,
				topics: fixtureTopicList,
			}),
		],
	}).compile()

	await application.init()

	return {
		application,
		notificationService: application.get(NotificationService),
		publisherService: application.get(PublisherService),
		transport,
	}
}

afterEach(() => {
	vi.restoreAllMocks()
})

describe('NotificationService.send on a publisher with no bus', () => {
	it('runs the worker in this process, on the stores the app provides', async () => {
		const { module, stores } = storesModule()
		const { application, notificationService, publisherService, transport } =
			await boot([
				module,
			])

		await stores.pushDevices.register({
			at: new Date(),
			audience: 'member',
			platform: 'apns',
			token: 'apns-token',
			user_id: ana.user_id,
		})
		notificationService.send(stayReceived, {
			identifier: 'cst_1',
			payload: {
				custody_stay_id: 'cst_1',
				gear_name: 'Bike 12m',
			},
			recipient_user_ids: [
				ana.user_id,
			],
			workspace_id: 'wsp_1',
		})
		await publisherService.flush()

		expect(stores.inbox.records).toEqual([
			expect.objectContaining({
				topic: 'custody.stay_received',
				user_id: 'usr_ana',
				workspace_id: 'wsp_1',
			}),
		])
		expect(transport.sent.map(({ to }) => to)).toEqual([
			[
				'ana@acme.com',
			],
		])
		expect(stores.pushSender.sent).toHaveLength(1)
		expect(stores.realtime.published).toHaveLength(1)
		expect(stores.deliveries.deliveries.map(({ status }) => status)).toEqual([
			'sent',
			'sent',
		])
		await application.close()
	})

	it('keeps everything in memory without providers, said once on first use', async () => {
		const warn = vi.spyOn(LoggerService.prototype, 'warn')
		const { application, notificationService, publisherService } = await boot()

		for (const identifier of [
			'otp_1',
			'otp_2',
		]) {
			notificationService.send(codeRequested, {
				identifier,
				payload: {
					code: '482913',
				},
				recipient_contacts: [
					{
						locale: 'pt-BR',
						phone: '+55 11 98765-0000',
					},
				],
			})
		}
		await publisherService.flush()

		const inMemory = warn.mock.calls.filter(([message]) =>
			String(message).startsWith('notifications kept in this process'),
		)

		expect(inMemory).toEqual([
			[
				"notifications kept in this process' memory (deliveries, inbox, preferences, push devices, push sender, realtime publisher): no provider under their tokens — a redelivery to another instance repeats them, and nothing survives a restart",
			],
		])
		expect(
			application
				.get(WhatsAppOutbox)
				.messagesTo('5511987650000')
				.map(({ template }) => template),
		).toEqual([
			'iam.code',
			'iam.code',
		])
		// The topic is mandatory and the contact has no address: no e-mail.
		expect(application.get(EmailOutbox).messages()).toEqual([])
		await application.close()
	})
})
