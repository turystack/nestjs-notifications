import {
	NOTIFICATION_CHANNELS,
	type NotificationChannel,
} from '@/notifications.constants.js'

import type { NotificationPreference } from '@/preference/preference.store.js'
import type { AnyTopic, TopicChannels } from '@/topic/topic.define.js'

/**
 * One switch of the preferences: a category on a channel, as a person sees
 * it. Every switch is optional — a mandatory topic has none, and is listed
 * in {@link NotificationPreferenceAlways} instead.
 */
export type NotificationPreferenceEntry = {
	category: string
	channel: NotificationChannel
	enabled: boolean
}

/**
 * A mandatory topic as the preferences show it: always sent, on these
 * channels, whatever the person chose — no switch.
 */
export type NotificationPreferenceAlways = {
	category: string
	/** The preference channels it goes out on, in the order of `NOTIFICATION_CHANNELS`. */
	channels: NotificationChannel[]
	topic: string
}

/** A stored choice as the resolution reads it. */
type StoredChoice = Pick<
	NotificationPreference,
	'audience' | 'channel' | 'enabled'
> & {
	category?: string
	/** The organization it is for; `null` or unset — the person's own. */
	organization_id?: string | null
}

/**
 * One choice per audience, category and channel: an organization's
 * overrides the person's own. The stores answer the person's own choices and those of
 * the organization asked for, so at most one of each is there.
 */
export function overridePreferences<T extends StoredChoice>(
	stored: readonly T[],
): T[] {
	const chosen = new Map<string, T>()

	for (const choice of stored) {
		const key = `${choice.audience ?? ''}\u0000${choice.category ?? ''}\u0000${choice.channel}`
		const current = chosen.get(key)
		const overrides =
			!current ||
			((current.organization_id ?? null) === null &&
				(choice.organization_id ?? null) !== null)

		if (overrides) {
			chosen.set(key, choice)
		}
	}

	return [
		...chosen.values(),
	]
}

/** Whether a topic declares a channel of the preferences. */
export function declaresChannel(
	// biome-ignore lint/suspicious/noExplicitAny: only which channels are set is read
	channels: TopicChannels<any>,
	channel: NotificationChannel,
): boolean {
	if (channel === 'in_app') {
		return channels.inApp === true
	}

	return channels[channel] !== undefined
}

/**
 * The switches the topics offer: one per category and channel some
 * optional topic of the category declares, by category then by the order
 * of `NOTIFICATION_CHANNELS`, all on. A mandatory topic adds none — a
 * switch it would get changes nothing.
 */
export function notificationPreferenceCatalog(
	topics: readonly AnyTopic[],
): NotificationPreferenceEntry[] {
	const entries = new Map<string, NotificationPreferenceEntry>()

	for (const topic of topics) {
		if (topic.mandatory) {
			continue
		}

		for (const channel of NOTIFICATION_CHANNELS) {
			const key = `${topic.category}\u0000${channel}`

			if (!declaresChannel(topic.channels, channel) || entries.has(key)) {
				continue
			}

			entries.set(key, {
				category: topic.category,
				channel,
				enabled: true,
			})
		}
	}

	return [
		...entries.values(),
	].sort((left, right) => {
		const byCategory = left.category.localeCompare(right.category)

		if (byCategory !== 0) {
			return byCategory
		}

		return (
			NOTIFICATION_CHANNELS.indexOf(left.channel) -
			NOTIFICATION_CHANNELS.indexOf(right.channel)
		)
	})
}

/**
 * The audiences one switch stands for: those of the optional topics of the
 * category that declare the channel, `null` for a topic of every app. One
 * in most catalogs; two when the category mixes topics of the app with
 * topics of every app on that channel — the switch then reads and writes
 * both.
 */
export function notificationPreferenceAudiences(
	topics: readonly AnyTopic[],
	entry: Pick<NotificationPreferenceEntry, 'category' | 'channel'>,
): (string | null)[] {
	return [
		...new Set(
			topics
				.filter(
					(topic) =>
						!topic.mandatory &&
						topic.category === entry.category &&
						declaresChannel(topic.channels, entry.channel),
				)
				.map((topic) => topic.audience),
		),
	]
}

/**
 * The mandatory topics, each with the preference channels it declares, by
 * category then id: what the preferences show as always sent. A topic on
 * no preference channel (realtime only) is not one.
 */
export function notificationPreferenceAlways(
	topics: readonly AnyTopic[],
): NotificationPreferenceAlways[] {
	return topics
		.filter((topic) => topic.mandatory)
		.map((topic) => ({
			category: topic.category,
			channels: NOTIFICATION_CHANNELS.filter((channel) =>
				declaresChannel(topic.channels, channel),
			),
			topic: topic.id,
		}))
		.filter((entry) => entry.channels.length > 0)
		.sort(
			(left, right) =>
				left.category.localeCompare(right.category) ||
				left.topic.localeCompare(right.topic),
		)
}

/**
 * The switches of one person: the catalog, each on unless the person turned
 * it off — for the organization, when a choice of it is stored, else their
 * own. A choice counts only for the topics of its own audience; a switch of
 * several audiences is on only when it is on for all of them. What the
 * preferences routes return.
 */
export function effectivePreferences(
	topics: readonly AnyTopic[],
	stored: readonly (StoredChoice & {
		category: string
	})[],
): NotificationPreferenceEntry[] {
	const choices = overridePreferences(stored)

	return notificationPreferenceCatalog(topics).map((entry) => {
		const audiences = notificationPreferenceAudiences(topics, entry)
		const turnedOff = choices.some(
			(choice) =>
				choice.enabled === false &&
				choice.category === entry.category &&
				choice.channel === entry.channel &&
				audiences.includes(choice.audience),
		)

		return {
			...entry,
			enabled: !turnedOff,
		}
	})
}

/**
 * The channels a topic reaches one person on: those it declares, minus
 * those the person turned off for its category in its own audience — unless
 * the topic is mandatory, which ignores the choice.
 */
export function enabledChannels(
	topic: AnyTopic,
	stored: readonly StoredChoice[],
): Set<NotificationChannel> {
	const enabled = new Set<NotificationChannel>()
	const choices = overridePreferences(stored)

	for (const channel of NOTIFICATION_CHANNELS) {
		if (!declaresChannel(topic.channels, channel)) {
			continue
		}

		const turnedOff =
			!topic.mandatory &&
			choices.some(
				(choice) =>
					choice.audience === topic.audience &&
					choice.channel === channel &&
					choice.enabled === false,
			)

		if (!turnedOff) {
			enabled.add(channel)
		}
	}

	return enabled
}
