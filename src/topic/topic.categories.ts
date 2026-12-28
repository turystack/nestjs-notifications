import type { AnyTopic } from '@/topic/topic.define.js'

/** The categories each app (audience) shows in its preferences, by audience. */
export type NotificationCategoriesByAudience = Readonly<
	Record<string, readonly string[]>
>

/**
 * Fails when a `'team'` topic declares no `permission`, or one that is not a
 * key of the project's catalogue — a typo no role grants, so nobody would be
 * notified. Every problem is named at once. Meant for a project's test:
 *
 * ```ts
 * it('asks every team topic for a permission of the catalogue', () => {
 *   assertTopicPermissions(notificationTopics, PERMISSION_KEYS)
 * })
 * ```
 *
 * @throws {Error}
 */
export function assertTopicPermissions(
	topics: readonly Pick<AnyTopic, 'id' | 'permission' | 'recipients'>[],
	catalogue: readonly string[],
): void {
	const known = new Set(catalogue)
	const problems: string[] = []

	for (const topic of topics) {
		if (topic.recipients !== 'team') {
			continue
		}

		if (topic.permission === null) {
			problems.push(`'${topic.id}' declares no permission`)
			continue
		}

		if (!known.has(topic.permission)) {
			problems.push(
				`'${topic.id}' asks for '${topic.permission}', not in the catalogue`,
			)
		}
	}

	if (problems.length > 0) {
		throw new Error(
			`[assertTopicPermissions] ${problems.length} team topic(s) without a permission of the catalogue: ${problems.join('; ')}`,
		)
	}
}

/**
 * Fails when a topic's category is not one its app allows — a typo or a
 * category no screen of that app knows would show as a stray switch. A
 * topic of every app (`audience` unset) must use a category every audience
 * of the map allows; a topic of an audience the map does not list fails
 * too. Every problem is named at once. Meant for a project's test:
 *
 * ```ts
 * it('uses only the categories of each app', () => {
 *   assertTopicCategories(notificationTopics, {
 *     console: ['billing', 'team'],
 *     member: ['billing', 'custody', 'event'],
 *   })
 * })
 * ```
 *
 * @throws {Error}
 */
export function assertTopicCategories(
	topics: readonly Pick<AnyTopic, 'audience' | 'category' | 'id'>[],
	allowed: NotificationCategoriesByAudience,
): void {
	const audiences = Object.keys(allowed)
	const problems: string[] = []

	for (const topic of topics) {
		if (topic.audience === null) {
			const refusing = audiences.filter(
				(audience) => !allowed[audience]?.includes(topic.category),
			)

			if (refusing.length > 0) {
				problems.push(
					`'${topic.id}' (every app) uses category '${topic.category}', not allowed in ${refusing.map((audience) => `'${audience}'`).join(', ')}`,
				)
			}

			continue
		}

		const categories = allowed[topic.audience]

		if (!categories) {
			problems.push(
				`'${topic.id}' is for audience '${topic.audience}', which the map does not list`,
			)
			continue
		}

		if (!categories.includes(topic.category)) {
			problems.push(
				`'${topic.id}' uses category '${topic.category}', not allowed in '${topic.audience}' (${categories.join(', ')})`,
			)
		}
	}

	if (problems.length > 0) {
		throw new Error(
			`[assertTopicCategories] ${problems.length} topic(s) use a category outside their app's: ${problems.join('; ')}`,
		)
	}
}
