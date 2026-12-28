import type { AnyNotificationTemplate } from '@/notifications.types.js'

import {
	type AnyNotificationRecipientGroup,
	isRecipientGroup,
	type NotificationRecipientsResolver,
} from '@/recipients/recipients.define.js'
import type { AnyTopic } from '@/topic/topic.define.js'

/** Topics by id — what `forRoot({ topics })` builds at boot. */
export type TopicRegistry = {
	/** The registered topic of that id. */
	get(id: string): AnyTopic | undefined
	/** The recipient groups the topics point at, each once. */
	groups(): readonly AnyNotificationRecipientGroup[]
	/** Every registered topic, in registration order. */
	list(): readonly AnyTopic[]
	/** The e-mail and WhatsApp templates the topics declare, each once. */
	templates(): readonly AnyNotificationTemplate[]
}

/**
 * Indexes the topics by id and gathers their templates. Two topics may share
 * a template (the same object); the template registry still refuses two
 * different templates of one channel under one id.
 *
 * @throws {Error} when two different topics share an id — the worker could
 * not tell which one an event names —, two different recipient groups share
 * an id, or an entry was not declared with `defineTopic`.
 */
export function createTopicRegistry(
	topics: readonly AnyTopic[],
): TopicRegistry {
	const byId = new Map<string, AnyTopic>()

	for (const topic of topics) {
		const isTopic =
			(
				topic as
					| {
							kind?: unknown
					  }
					| undefined
			)?.kind === 'topic'

		if (!isTopic) {
			throw new Error(
				`[NotificationsModule] topic '${String(
					(
						topic as
							| {
									id?: unknown
							  }
							| undefined
					)?.id,
				)}' was not declared with defineTopic`,
			)
		}

		const existing = byId.get(topic.id)

		if (existing && existing !== topic) {
			throw new Error(
				`[NotificationsModule] two topics share the id '${topic.id}' — ids must be unique`,
			)
		}

		byId.set(topic.id, topic)
	}

	const templates = new Set<AnyNotificationTemplate>()
	const groups = new Map<string, AnyNotificationRecipientGroup>()

	for (const topic of byId.values()) {
		if (isRecipientGroup(topic.recipients)) {
			const group = topic.recipients
			const existing = groups.get(group.id)

			if (existing && existing !== group) {
				throw new Error(
					`[NotificationsModule] two recipient groups share the id '${group.id}' — ids must be unique`,
				)
			}

			groups.set(group.id, group)
		}

		if (topic.channels.email) {
			templates.add(topic.channels.email.template)
		}

		if (topic.channels.whatsapp) {
			templates.add(topic.channels.whatsapp.template)
		}
	}

	const list = [
		...byId.values(),
	]
	const templateList = [
		...templates,
	]
	const groupList = [
		...groups.values(),
	]

	return {
		get: (id) => byId.get(id),
		groups: () => groupList,
		list: () => list,
		templates: () => templateList,
	}
}

/**
 * Fails when a topic sends to a recipient group whose resolver `lookup`
 * cannot find — no module registers its provider — naming every topic and
 * group missing one, so the boot says it instead of the worker's first run.
 *
 * @throws {Error}
 */
export function assertRecipientGroups(
	topics: TopicRegistry,
	lookup: (
		group: AnyNotificationRecipientGroup,
	) => NotificationRecipientsResolver | undefined,
): void {
	const missing = topics.groups().filter((group) => !lookup(group))

	if (missing.length === 0) {
		return
	}

	const named = missing.map((group) => {
		const senders = topics
			.list()
			.filter((topic) => topic.recipients === group)
			.map((topic) => `'${topic.id}'`)

		return `'${group.id}' (${group.resolve.name}, sent by ${senders.join(', ')})`
	})

	throw new Error(
		`[NotificationsModule] recipient group ${named.join(', ')} has no resolver — register its provider in the domain's module`,
	)
}
