import { Inject, Injectable } from '@nestjs/common'
import { isAppError, isLogged, markLogged } from '@turystack/exceptions'
import type { I18nTranslator } from '@turystack/nestjs-i18n'

import type {
	NotificationRequest,
	NotificationRequestContact,
} from '@/notification.event.js'
import {
	type DeliveryChannel,
	NOTIFICATIONS_RUNTIME,
	type NotificationChannel,
} from '@/notifications.constants.js'
import {
	NotificationDeliveryBusyError,
	NotificationI18nMissingError,
	NotificationRecipientsInvalidError,
	NotificationRecipientsUnavailableError,
	NotificationRenderError,
	NotificationTopicUnknownError,
	NotificationTransportError,
} from '@/notifications.errors.js'
import type {
	NotificationStores,
	NotificationsRuntime,
} from '@/notifications.runtime.js'

import { ChannelService } from '@/channel/channel.service.js'
import { deliveryKey, inboxKey } from '@/delivery/delivery.key.js'
import type { NotificationInboxRecord } from '@/inbox/inbox.store.js'
import { enabledChannels } from '@/preference/preference.resolve.js'
import type { NotificationPreference } from '@/preference/preference.store.js'
import type {
	NotificationPushDevice,
	NotificationPushResult,
} from '@/push/push.types.js'
import { userRealtimeChannel } from '@/realtime/realtime.publisher.js'
import { isRecipientGroup } from '@/recipients/recipients.define.js'
import type {
	NotificationRecipient,
	NotificationRecipientsPort,
} from '@/recipients/recipients.types.js'
import type { AnyTopic, TopicPushContent } from '@/topic/topic.define.js'
import { safeParse } from '@/topic/topic.parse.js'
import { toWhatsAppNumber } from '@/whatsapp/whatsapp.phone.js'

/**
 * What became of one delivery: `sent` now, `skipped` (sent before — a
 * redelivery), `invalid_token` (the device was marked and left), `failed`
 * (thrown after the others ran).
 */
export type NotificationDeliveryOutcome = {
	channel: DeliveryChannel
	key: string
	outcome: 'failed' | 'invalid_token' | 'sent' | 'skipped'
}

/** What one run of the worker did. */
export type NotificationProcessed = {
	deliveries: NotificationDeliveryOutcome[]
	/** The inbox rows of this notification — created now or found from a previous run. */
	notifications: NotificationInboxRecord[]
	topic: string
}

/** The static `code` of a lib error; `unexpected` otherwise. */
function codeOf(error: unknown): string {
	const code = (
		error as
			| {
					constructor?: {
						code?: unknown
					}
			  }
			| undefined
	)?.constructor?.code

	return typeof code === 'string' ? code : 'unexpected'
}

/** The name of a thrown value, never its message. */
function nameOf(error: unknown): string {
	const name = (
		error as
			| {
					name?: unknown
			  }
			| undefined
	)?.name

	return typeof name === 'string' && name !== '' ? name : 'Error'
}

/** One run's state: the topic, the parsed payload and what was done. */
type Run = {
	failures: unknown[]
	identifier: string
	payload: Record<string, unknown>
	processed: NotificationProcessed
	request: NotificationRequest
	stores: NotificationStores
	topic: AnyTopic
}

/**
 * The worker's body behind `NotificationHandler`: one `NotificationRequested`
 * in, every channel of every person out.
 *
 * 1. resolves the recipients the topic declares — the listed people by
 *    id, a recipient group through the domain's resolver, an
 *    organization's or a workspace's team through the app's
 *    `NotificationRecipientsPort`, only who holds the topic's `permission`
 *    (its owners when a mandatory topic finds nobody) — less the actor on a
 *    topic with `notifyActor: false`;
 * 2. applies each person's preferences — those of the topic's `audience`
 *    only, their own overridden by those of the notification's
 *    organization (a mandatory topic ignores them);
 * 3. records the inbox row (once per fact and person), tells an open inbox
 *    over realtime, and delivers e-mail, WhatsApp and push — each delivery
 *    claimed in the delivery store under
 *    `<channel>:<topic>:<recipient>:<identifier>`, so a redelivered record
 *    sends only what did not go yet.
 *
 * Every delivery is tried; when one failed, the first failure is thrown
 * after the others ran, so the record is retried and lands in the DLQ after
 * `maxReceive`. A push token the provider refused marks the device and does
 * not fail the run; neither does a realtime failure, nor a store that
 * could not record a message the provider had already taken.
 */
@Injectable()
export class NotificationPipeline {
	constructor(
		@Inject(NOTIFICATIONS_RUNTIME)
		private readonly _runtime: NotificationsRuntime,
		@Inject(ChannelService)
		private readonly _channelService: ChannelService,
	) {}

	/**
	 * Fails when a topic sends to a recipient group whose resolver no module
	 * of this process registers — called on the boot of whoever delivers.
	 *
	 * @throws {Error}
	 */
	assertRecipientGroups(): void {
		this._runtime.assertRecipientGroups()
	}

	/**
	 * Processes one notification.
	 *
	 * @throws {NotificationTopicUnknownError | NotificationPayloadInvalidError |
	 * NotificationRecipientsUnavailableError} before any channel, and the
	 * first refusal of a provider after every channel ran. An error of the
	 * stores or of realtime goes up at once.
	 */
	async process(request: NotificationRequest): Promise<NotificationProcessed> {
		const topic = this._runtime.topics.get(request.topic)
		let run: Run

		try {
			if (!topic) {
				throw new NotificationTopicUnknownError(request.topic)
			}

			run = {
				failures: [],
				identifier: request.fact_identifier ?? request.identifier,
				payload: safeParse(topic.id, topic.payload, request.payload) as Record<
					string,
					unknown
				>,
				processed: {
					deliveries: [],
					notifications: [],
					topic: topic.id,
				},
				request,
				stores: this._runtime.stores(),
				topic,
			}

			const people = await this._people(topic, request)
			const preferences = await this._preferences(run, people)

			for (const person of people) {
				await this._notifyPerson(
					run,
					person,
					enabledChannels(
						topic,
						preferences.filter(
							(preference) => preference.user_id === person.user_id,
						),
					),
				)
			}

			for (const contact of request.recipients.kind === 'people'
				? request.recipients.contacts
				: []) {
				await this._notifyContact(run, contact)
			}
		} catch (error) {
			throw this._failed(error, {
				topic: request.topic,
			})
		}

		this._runtime.logger.info('notification processed', {
			deliveries: run.processed.deliveries.length,
			failed: run.failures.length,
			notifications: run.processed.notifications.length,
			topic: topic.id,
		})

		if (run.failures.length > 0) {
			throw run.failures[0]
		}

		return run.processed
	}

	/**
	 * The people the request names, each once, as the app's port returns
	 * them — the actor left out when the topic says `notifyActor: false`.
	 */
	private async _people(
		topic: AnyTopic,
		request: NotificationRequest,
	): Promise<NotificationRecipient[]> {
		const found = await this._found(topic, request)
		const actor = topic.notifyActor ? null : (request.actor_user_id ?? null)
		const byId = new Map<string, NotificationRecipient>()

		for (const person of found) {
			if (person.user_id !== actor && !byId.has(person.user_id)) {
				byId.set(person.user_id, person)
			}
		}

		return [
			...byId.values(),
		]
	}

	/** The people the request's recipients resolve to, as the app's port returns them. */
	private async _found(
		topic: AnyTopic,
		request: NotificationRequest,
	): Promise<readonly NotificationRecipient[]> {
		const { recipients } = request
		const userIds =
			recipients.kind === 'people'
				? recipients.user_ids
				: recipients.kind === 'group'
					? await this._groupUserIds(topic, request)
					: undefined

		if (userIds?.length === 0) {
			return []
		}

		const port = this._runtime.recipients()

		if (!port) {
			throw new NotificationRecipientsUnavailableError(topic.id)
		}

		if (recipients.kind === 'organization') {
			return this._teamOrOwners(topic, request, port, () =>
				port.findOrganizationTeam({
					organization_id: recipients.organization_id,
					permission: topic.permission,
				}),
			)
		}

		if (recipients.kind === 'workspace') {
			return this._teamOrOwners(topic, request, port, () =>
				port.findWorkspaceTeam({
					permission: topic.permission,
					workspace_id: recipients.workspace_id,
				}),
			)
		}

		return port.findUsers({
			user_ids: userIds ?? [],
		})
	}

	/**
	 * The team as the port answers it, by the permissions held now, not on
	 * `send`. A team nobody is found in is said in the log, and a mandatory
	 * topic then goes to who answers for the organization: a notice that must
	 * arrive cannot depend on someone having been given a permission.
	 */
	private async _teamOrOwners(
		topic: AnyTopic,
		request: NotificationRequest,
		port: NotificationRecipientsPort,
		findTeam: () => Promise<readonly NotificationRecipient[]>,
	): Promise<readonly NotificationRecipient[]> {
		const team = await findTeam()

		if (team.length > 0) {
			return team
		}

		const { recipients } = request
		const organization_id =
			recipients.kind === 'organization'
				? recipients.organization_id
				: (request.organization_id ?? null)
		const owners = topic.mandatory
			? await port.findTeamOwners({
					organization_id,
					workspace_id: request.workspace_id,
				})
			: []

		this._runtime.logger.warn('notification team empty', {
			mandatory: topic.mandatory,
			organization_id,
			owners: owners.length,
			permission: topic.permission,
			topic: topic.id,
			workspace_id: request.workspace_id,
		})

		return owners
	}

	/**
	 * The user ids the domain's resolver answers for the group's input —
	 * run here, in the worker, after the use-case committed. A request whose
	 * group is not the topic's (a topic changed between send and delivery)
	 * fails, as a payload the schema no longer takes does.
	 */
	private async _groupUserIds(
		topic: AnyTopic,
		request: NotificationRequest,
	): Promise<string[]> {
		const { recipients } = request
		const group = isRecipientGroup(topic.recipients)
			? topic.recipients
			: undefined

		if (recipients.kind !== 'group' || group?.id !== recipients.group) {
			throw new NotificationRecipientsInvalidError(topic.id, 'group')
		}

		const resolver = this._runtime.recipientGroup(group)

		if (!resolver) {
			throw new NotificationRecipientsUnavailableError(topic.id)
		}

		const input = safeParse(topic.id, group.input, recipients.input)
		const resolved = await resolver.resolve(input, {
			organization_id: request.organization_id ?? null,
			workspace_id: request.workspace_id,
		})

		if (!Array.isArray(resolved)) {
			throw new NotificationRecipientsInvalidError(topic.id, 'group_result')
		}

		return [
			...new Set(
				resolved.filter(
					(userId): userId is string =>
						typeof userId === 'string' && userId.trim() !== '',
				),
			),
		]
	}

	/**
	 * The stored choices of the people for the topic's audience and category;
	 * none for a mandatory topic.
	 */
	private async _preferences(
		run: Run,
		people: readonly NotificationRecipient[],
	): Promise<readonly NotificationPreference[]> {
		if (run.topic.mandatory || people.length === 0) {
			return []
		}

		return run.stores.preferences.findByUsers({
			audience: run.topic.audience,
			category: run.topic.category,
			organization_id: run.request.organization_id ?? null,
			user_ids: people.map((person) => person.user_id),
		})
	}

	private async _notifyPerson(
		run: Run,
		person: NotificationRecipient,
		enabled: Set<NotificationChannel>,
	): Promise<void> {
		const { channels } = run.topic
		const notification = enabled.has('in_app')
			? await this._recordInbox(run, person)
			: undefined

		if (channels.realtime) {
			// With the inbox, only a row created now is news to an open inbox;
			// without it, the signal itself is the notification.
			const tell = channels.inApp ? notification?.created === true : true

			if (tell) {
				await this._publishRealtime(
					run,
					person,
					notification?.record.notification_id ?? null,
				)
			}
		}

		if (channels.email && enabled.has('email') && person.email) {
			await this._email(run, person.user_id, person.user_id, {
				email: person.email,
				locale: person.locale,
			})
		}

		if (channels.whatsapp && enabled.has('whatsapp') && person.phone) {
			await this._whatsApp(run, person.user_id, {
				locale: person.locale,
				phone: person.phone,
			})
		}

		if (channels.push && enabled.has('push')) {
			await this._push(
				run,
				person,
				notification?.record.notification_id ?? null,
			)
		}
	}

	/** Someone without an account: e-mail and WhatsApp only, no preferences. */
	private async _notifyContact(
		run: Run,
		contact: NotificationRequestContact,
	): Promise<void> {
		const { channels } = run.topic

		if (channels.email && contact.email) {
			await this._email(run, contact.email, null, {
				email: contact.email,
				locale: contact.locale,
			})
		}

		if (channels.whatsapp && contact.phone) {
			await this._whatsApp(run, null, {
				locale: contact.locale,
				phone: contact.phone,
			})
		}
	}

	private async _recordInbox(
		run: Run,
		person: NotificationRecipient,
	): Promise<{
		created: boolean
		record: NotificationInboxRecord
	}> {
		const { created, notification } = await run.stores.inbox.record({
			actor_user_id: run.request.actor_user_id ?? null,
			audience: run.topic.audience,
			category: run.topic.category,
			key: inboxKey(run.topic.id, person.user_id, run.identifier),
			organization_id: run.request.organization_id ?? null,
			payload: run.request.payload,
			recorded_at: this._runtime.clock(),
			topic: run.topic.id,
			user_id: person.user_id,
			workspace_id: run.request.workspace_id,
		})

		run.processed.notifications.push(notification)

		return {
			created,
			record: notification,
		}
	}

	/** Tells the person's open inbox. */
	private async _publishRealtime(
		run: Run,
		person: NotificationRecipient,
		notificationId: string | null,
	): Promise<void> {
		await run.stores.realtime.publish({
			channel: userRealtimeChannel(person.user_id),
			event: {
				audience: run.topic.audience,
				category: run.topic.category,
				notification_id: notificationId,
				organization_id: run.request.organization_id ?? null,
				topic: run.topic.id,
				type: 'notification.created',
				workspace_id: run.request.workspace_id,
			},
		})
	}

	private async _email(
		run: Run,
		recipient: string,
		userId: string | null,
		target: {
			email: string
			locale: string
		},
	): Promise<void> {
		const template = run.topic.channels.email?.template

		if (!template) {
			return
		}

		await this._deliver(run, 'email', recipient, userId, async (key) => {
			const sent = await this._channelService.send(template, run.payload, {
				...(run.request.email_headers && {
					headers: run.request.email_headers,
				}),
				identifier: key,
				locale: target.locale,
				to: target.email,
			})

			return {
				outcome: 'sent',
				provider_message_id: sent.messageId ?? null,
			}
		})
	}

	private async _whatsApp(
		run: Run,
		userId: string | null,
		target: {
			locale: string
			phone: string
		},
	): Promise<void> {
		const template = run.topic.channels.whatsapp?.template

		if (!template) {
			return
		}

		const number = toWhatsAppNumber(target.phone)

		// A number the app stored badly never becomes valid on a retry: the
		// person is skipped on this channel and the log says why.
		if (number === undefined) {
			this._runtime.logger.info('notification skipped', {
				channel: 'whatsapp',
				reason: 'phone_invalid',
				topic: run.topic.id,
				...(userId !== null && {
					user_id: userId,
				}),
			})

			return
		}

		await this._deliver(
			run,
			'whatsapp',
			userId ?? number,
			userId,
			async (key) => {
				const sent = await this._channelService.send(template, run.payload, {
					identifier: key,
					locale: target.locale,
					...(run.request.whatsapp_metadata && {
						metadata: run.request.whatsapp_metadata,
					}),
					to: number,
				})

				return {
					outcome: 'sent',
					provider_message_id: sent.messageId ?? null,
				}
			},
		)
	}

	/** Whether the app a device registered from shows the topic. */
	private _isShownOn(topic: AnyTopic, device: NotificationPushDevice): boolean {
		const audiences = this._runtime.pushTopicAudiences
		const audience = Object.hasOwn(audiences, device.audience)
			? audiences[device.audience]
			: device.audience

		return (
			topic.audience === null ||
			audience === null ||
			topic.audience === audience
		)
	}

	/**
	 * A push to each active device of the person whose app shows the topic,
	 * each its own delivery.
	 */
	private async _push(
		run: Run,
		person: NotificationRecipient,
		notificationId: string | null,
	): Promise<void> {
		const build = run.topic.channels.push

		if (!build) {
			return
		}

		const active = await run.stores.pushDevices.findActiveByUser({
			user_id: person.user_id,
		})
		const devices = active.filter((device) =>
			this._isShownOn(run.topic, device),
		)

		if (devices.length === 0) {
			return
		}

		let content: TopicPushContent | undefined
		let renderFailure: unknown

		for (const device of devices) {
			let sent: NotificationPushResult | undefined

			await this._deliver(
				run,
				'push',
				device.push_device_id,
				person.user_id,
				async () => {
					if (renderFailure) {
						throw renderFailure
					}

					try {
						content ??= await this._renderPush(run, build, person.locale)
					} catch (error) {
						renderFailure = error
						throw error
					}

					sent = await this._sendPush(run, device, content, notificationId)

					return sent
				},
			)

			await this._forgetInvalidDevice(run, device, sent)
		}
	}

	/** Marks a device whose token the provider refused for good. */
	private async _forgetInvalidDevice(
		run: Run,
		device: NotificationPushDevice,
		sent: NotificationPushResult | undefined,
	): Promise<void> {
		if (sent?.outcome !== 'invalid_token') {
			return
		}

		await run.stores.pushDevices.markInvalid({
			at: this._runtime.clock(),
			push_device_id: device.push_device_id,
			reason: sent.reason,
		})
		this._runtime.logger.info('push device invalidated', {
			platform: device.platform,
			push_device_id: device.push_device_id,
			reason: sent.reason,
			topic: run.topic.id,
			user_id: device.user_id,
		})
	}

	private async _renderPush(
		run: Run,
		build: NonNullable<AnyTopic['channels']['push']>,
		locale: string,
	): Promise<TopicPushContent> {
		let i18n: ReturnType<NotificationsRuntime['i18n']>
		let translate: I18nTranslator

		try {
			i18n = this._runtime.i18n()
		} catch (error) {
			throw new NotificationRenderError('push', run.topic.id, nameOf(error))
		}

		if (!i18n) {
			throw new NotificationI18nMissingError('push', run.topic.id)
		}

		try {
			translate = await i18n.get(i18n.resolve(locale), {
				strict: true,
			})
		} catch (error) {
			throw new NotificationRenderError('push', run.topic.id, nameOf(error))
		}

		let content: TopicPushContent

		try {
			content = build(translate, run.payload)
		} catch (error) {
			throw new NotificationRenderError('push', run.topic.id, nameOf(error))
		}

		const valid =
			typeof content?.title === 'string' &&
			typeof content.body === 'string' &&
			(content.open === undefined || typeof content.open === 'string')

		if (!valid) {
			throw new NotificationRenderError('push', run.topic.id, 'InvalidContent')
		}

		return content
	}

	private async _sendPush(
		run: Run,
		device: NotificationPushDevice,
		content: TopicPushContent,
		notificationId: string | null,
	): Promise<NotificationPushResult> {
		const sender = run.stores.pushSender
		try {
			return await sender.send({
				body: content.body,
				device,
				notification_id: notificationId,
				open: content.open ?? null,
				title: content.title,
				topic: run.topic.id,
			})
		} catch (error) {
			throw new NotificationTransportError(
				'push',
				run.topic.id,
				sender.name,
				nameOf(error),
			)
		}
	}

	/**
	 * One delivery, once: claims its key, runs `send` when this worker holds
	 * it, and records the outcome. A failure is kept for the end of the run.
	 */
	private async _deliver(
		run: Run,
		channel: DeliveryChannel,
		recipient: string,
		userId: string | null,
		send: (key: string) => Promise<NotificationPushResult>,
	): Promise<void> {
		const key = deliveryKey(channel, run.topic.id, recipient, run.identifier)
		const { deliveries } = run.stores
		const outcome = (value: NotificationDeliveryOutcome['outcome']) => {
			run.processed.deliveries.push({
				channel,
				key,
				outcome: value,
			})
		}

		const failed = (error: unknown) => {
			outcome('failed')
			run.failures.push(
				this._failed(error, {
					channel,
					key,
					topic: run.topic.id,
				}),
			)
		}

		const claim = await deliveries.claim({
			channel,
			key,
			lease_milliseconds: this._runtime.deliveryLeaseMilliseconds,
			now: this._runtime.clock(),
			recipient,
			topic: run.topic.id,
			user_id: userId,
			workspace_id: run.request.workspace_id,
		})

		if (claim.outcome === 'sent') {
			outcome('skipped')

			return
		}

		if (claim.outcome === 'busy') {
			failed(new NotificationDeliveryBusyError(channel, key))

			return
		}

		const { attempts } = claim.delivery
		let result: NotificationPushResult

		try {
			result = await send(key)
		} catch (error) {
			failed(error)
			await deliveries.markFailed({
				at: this._runtime.clock(),
				attempts,
				error_code: codeOf(error),
				key,
			})

			return
		}

		if (result.outcome === 'invalid_token') {
			await deliveries.markFailed({
				at: this._runtime.clock(),
				attempts,
				error_code: 'invalid_token',
				key,
			})
			outcome('invalid_token')

			return
		}

		await deliveries.markSent({
			at: this._runtime.clock(),
			key,
			provider_message_id: result.provider_message_id,
		})
		outcome('sent')
	}

	/**
	 * Logs a failure once — `notification failed`, with the fixed code of
	 * the lib's errors, or `unexpected` and the error itself — and flags an
	 * app error logged, so the exception filter does not log it again. The
	 * channel deliverer already logged its own (`message failed`); those are
	 * returned as they are.
	 */
	private _failed(error: unknown, fields: Record<string, unknown>): unknown {
		if (!isLogged(error)) {
			const code = codeOf(error)

			this._runtime.logger.error('notification failed', {
				code,
				...(code === 'unexpected' && {
					error,
				}),
				...fields,
			})
		}

		if (isAppError(error)) {
			markLogged(error)
		}

		return error
	}
}
