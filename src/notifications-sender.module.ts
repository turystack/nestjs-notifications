import { type DynamicModule, Module } from '@nestjs/common'
import { ModuleRef, ModulesContainer } from '@nestjs/core'
import { ConfigService } from '@turystack/nestjs-config'
import { PublisherService } from '@turystack/nestjs-events/publisher'
import { LoggerService } from '@turystack/nestjs-logger'

import { requestPublisher } from '@/notification.publish.js'
import { NotificationService } from '@/notification.service.js'
import {
	EMAIL_HEADERS,
	NOTIFICATION_REALTIME_PUBLISHER,
	NOTIFICATIONS_RUNTIME,
	WHATSAPP_METADATA,
} from '@/notifications.constants.js'
import {
	assertRegisteredOnce,
	lookup,
	lookupOnce,
} from '@/notifications.registration.js'
import type { NotificationSenderRuntime } from '@/notifications.runtime.js'
import type { NotificationsModuleOptions } from '@/notifications.types.js'

import type { EmailHeadersContributor } from '@/email/email.types.js'
import { MemoryNotificationRealtimePublisher } from '@/realtime/memory.realtime.publisher.js'
import { createRealtimePublisher } from '@/realtime/realtime.factory.js'
import type { NotificationRealtimePublisher } from '@/realtime/realtime.publisher.js'
import { RealtimeService } from '@/realtime/realtime.service.js'
import { createTopicRegistry } from '@/topic/topic.registry.js'
import type { WhatsAppMetadataContributor } from '@/whatsapp/whatsapp.types.js'

/** What a process that only asks for notifications configures. */
export type NotificationsSenderOptions = Pick<
	NotificationsModuleOptions,
	'realtime' | 'topics'
>

/** Options as a plain object, or a factory that reads `ConfigService`. */
export type NotificationsSenderOptionsInput =
	| NotificationsSenderOptions
	| ((config: ConfigService) => NotificationsSenderOptions)

/**
 * `NotificationService` and `RealtimeService` alone, for a process that asks
 * for notifications and delivers none: every worker but the one whose handler
 * extends `NotificationHandler`. The same `send`, the same checks, the same
 * event — without the inbox, the e-mail renderer, the transports and the
 * push senders, which a bundle then leaves out.
 *
 * The process that delivers, and the API that serves the inbox, register
 * `NotificationsModule.forRoot` instead — one of the two per app.
 */
@Module({})
export class NotificationsSenderModule {
	/**
	 * @example
	 * ```ts
	 * NotificationsSenderModule.forRoot((config) => ({
	 *   realtime: realtimeOptionsOf(config),
	 *   topics: APP_TOPICS,
	 * }))
	 * ```
	 */
	static forRoot(options: NotificationsSenderOptionsInput): DynamicModule {
		return {
			exports: [
				NotificationService,
				RealtimeService,
			],
			global: true,
			module: NotificationsSenderModule,
			providers: [
				{
					inject: [
						ModuleRef,
						ModulesContainer,
						{
							optional: true,
							token: ConfigService,
						},
						{
							optional: true,
							token: PublisherService,
						},
					],
					provide: NOTIFICATIONS_RUNTIME,
					useFactory: (
						ref: ModuleRef,
						modules: ModulesContainer,
						config?: ConfigService,
						publisher?: PublisherService,
					): NotificationSenderRuntime => {
						assertRegisteredOnce(modules)

						const resolved = NotificationsSenderModule._resolveOptions(
							options,
							config,
						)
						const configured = createRealtimePublisher(resolved.realtime)
						let realtime: NotificationRealtimePublisher | undefined

						return {
							email: {
								headers: lookupOnce<EmailHeadersContributor>(
									ref,
									EMAIL_HEADERS,
								),
							},
							logger: new LoggerService('Notifications'),
							...(publisher && {
								publish: requestPublisher(publisher),
								track: (work: Promise<void>) => publisher.track(work),
							}),
							stores: () => {
								realtime ??=
									lookup<NotificationRealtimePublisher>(
										ref,
										NOTIFICATION_REALTIME_PUBLISHER,
									) ??
									configured ??
									new MemoryNotificationRealtimePublisher()

								return {
									realtime,
								}
							},
							topics: createTopicRegistry(resolved.topics),
							whatsapp: {
								metadata: lookupOnce<WhatsAppMetadataContributor>(
									ref,
									WHATSAPP_METADATA,
								),
							},
						}
					},
				},
				NotificationService,
				RealtimeService,
			],
		}
	}

	private static _resolveOptions(
		options: NotificationsSenderOptionsInput,
		config?: ConfigService,
	): NotificationsSenderOptions {
		if (typeof options !== 'function') {
			return options
		}

		if (!config) {
			throw new Error(
				'[NotificationsSenderModule] forRoot((config) => ...) requires ConfigModule (@turystack/nestjs-config) to be registered',
			)
		}

		return options(config)
	}
}
