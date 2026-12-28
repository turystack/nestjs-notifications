import { Inject, Injectable } from '@nestjs/common'

import { NOTIFICATIONS_RUNTIME } from '@/notifications.constants.js'
import { NotificationPreferenceInvalidError } from '@/notifications.errors.js'
import type { NotificationsRuntime } from '@/notifications.runtime.js'

import {
	effectivePreferences,
	type NotificationPreferenceAlways,
	type NotificationPreferenceEntry,
	notificationPreferenceAlways,
	notificationPreferenceAudiences,
	notificationPreferenceCatalog,
} from '@/preference/preference.resolve.js'
import type { NotificationPreferenceChoice } from '@/preference/preference.store.js'
import type { AnyTopic } from '@/topic/topic.define.js'

/** Whose switches, as one app shows them. */
export type NotificationPreferenceScope = {
	/**
	 * Only the topics of this app and of every app; unset, every topic. A
	 * change is stored for the audience of the topics it silences, so the
	 * same category in another app keeps its own switch.
	 */
	audience?: string | null
	/**
	 * Whether the person holds a permission key, as the session decides it:
	 * a `'team'` topic whose `permission` they do not hold offers them no
	 * switch and no `always` line — they are never sent it. Unset, every
	 * topic is offered.
	 */
	can?: (permission: string) => boolean
	/**
	 * The organization the switches are for: they read the person's own
	 * overridden by that organization's, and a change is saved for it
	 * alone. Unset or `null`, the person's own.
	 */
	organization_id?: string | null
	user_id: string
}

/**
 * A person's switches — one per category and channel the optional topics
 * offer — and the mandatory topics, always sent, as the preference routes
 * read and change them. Global, next to `NotificationService`.
 */
@Injectable()
export class NotificationPreferenceService {
	constructor(
		@Inject(NOTIFICATIONS_RUNTIME)
		private readonly _runtime: NotificationsRuntime,
	) {}

	/** The effective switches: on unless the person turned one off. */
	async list(
		input: NotificationPreferenceScope,
	): Promise<NotificationPreferenceEntry[]> {
		const stored = await this._runtime.stores().preferences.findByUser({
			organization_id: input.organization_id ?? null,
			user_id: input.user_id,
		})

		return effectivePreferences(this._receivable(input), stored)
	}

	/**
	 * The mandatory topics of the scope's app the person can receive — always
	 * sent, on the channels each lists; none of them has a switch.
	 */
	always(
		input: Pick<NotificationPreferenceScope, 'audience' | 'can'>,
	): NotificationPreferenceAlways[] {
		return notificationPreferenceAlways(this._receivable(input))
	}

	/**
	 * Saves the choices — all or none — and answers the effective switches.
	 * A choice is stored once per audience its switch stands for: the app's,
	 * and `null` for the topics of every app, which it silences everywhere.
	 *
	 * A switch of the app the person holds no permission for is saved like any
	 * other and left out of the answer: a permission taken between reading the
	 * switches and changing them never fails the change, and the choice counts
	 * again when the permission comes back.
	 *
	 * @throws {NotificationPreferenceInvalidError} on a category and channel
	 * that is not a switch of the scope's catalog — no topic of the app
	 * offers it, or only mandatory ones do.
	 */
	async update(
		input: NotificationPreferenceScope & {
			choices: readonly NotificationPreferenceChoice[]
		},
	): Promise<NotificationPreferenceEntry[]> {
		const topics = this._topics(input)
		const catalog = notificationPreferenceCatalog(topics)

		for (const choice of input.choices) {
			const isSwitch = catalog.some(
				(candidate) =>
					candidate.category === choice.category &&
					candidate.channel === choice.channel,
			)

			if (isSwitch) {
				continue
			}

			// Only for the log line: an always-sent pair, or one nobody offers.
			const mandatory = notificationPreferenceAlways(topics).some(
				(entry) =>
					entry.category === choice.category &&
					entry.channels.includes(choice.channel),
			)

			throw new NotificationPreferenceInvalidError(
				choice.category,
				choice.channel,
				mandatory ? 'mandatory' : 'unknown',
			)
		}

		await this._runtime.stores().preferences.save({
			choices: input.choices.flatMap((choice) =>
				notificationPreferenceAudiences(topics, choice).map((audience) => ({
					audience,
					category: choice.category,
					channel: choice.channel,
					enabled: choice.enabled,
				})),
			),
			organization_id: input.organization_id ?? null,
			user_id: input.user_id,
		})

		return this.list(input)
	}

	/** The topics of the scope's app the person can be sent. */
	private _receivable(
		scope: Pick<NotificationPreferenceScope, 'audience' | 'can'>,
	): readonly AnyTopic[] {
		const { can } = scope
		const topics = this._topics(scope)

		return can
			? topics.filter(
					(topic) => topic.permission === null || can(topic.permission),
				)
			: topics
	}

	private _topics(
		scope: Pick<NotificationPreferenceScope, 'audience'>,
	): readonly AnyTopic[] {
		const topics = this._runtime.topics.list()

		if (scope.audience === undefined) {
			return topics
		}

		return topics.filter(
			(topic) => topic.audience === null || topic.audience === scope.audience,
		)
	}
}
