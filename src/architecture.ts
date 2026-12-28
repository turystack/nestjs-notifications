import {
	type AlertArchitectureEntry,
	notificationsArchitectureRegistry,
	type TemplateArchitectureEntry,
	type TopicArchitectureEntry,
} from '@/architecture.registry.js'

import { toWhatsAppLanguage } from '@/whatsapp/whatsapp.define.js'

/**
 * What the topics and templates say about themselves, for a project's
 * architecture document: every topic `defineTopic` declared in this
 * process — its id, category, audience, whether it is mandatory, who it
 * goes to and its channels — and every e-mail and WhatsApp template a `define*` declared —
 * its id, the topics that send it, and the languages it goes out in;
 * for WhatsApp, the template's name and category in WhatsApp Manager, so
 * the owner can check them against Meta — or, for a name and languages set
 * per environment, the names of the variables that set them. Plain data: no render, no
 * property, no environment value. Only what the process imported is here.
 *
 * The languages are the app's locales, read when this describes from the
 * registry `I18nModule.forRoot` writes (`@turystack/nestjs-i18n`, under
 * `Symbol.for('@turystack/nestjs-i18n:architecture')` on `globalThis` — no
 * import of that package). No `forRoot` with a plain object: `[]`.
 */

/** The package that describes the sections. */
export const NOTIFICATIONS_ARCHITECTURE_SOURCE =
	'@turystack/nestjs-notifications'

export type ArchitectureContext = {
	appDir?: string
	root?: string
}

export type ArchitectureItem = {
	id: string
} & Record<string, unknown>

export type ArchitectureSection<
	Item extends ArchitectureItem = ArchitectureItem,
> = {
	items: Item[]
	meta?: Record<string, unknown>
	section: string
	source: string
	version: 1
}

export type EmailArchitectureTemplate = {
	id: string
	/** The app's locales, sorted. */
	languages: string[]
	/** The topics whose e-mail channel sends it, sorted. */
	topics: string[]
}

export type WhatsAppArchitectureTemplate = {
	/** Meta's category, when the definition says it; `null` when it does not. */
	category: 'authentication' | null
	/**
	 * The variables that set the name and the languages per environment —
	 * names only, the values live in each stage's configuration. Present
	 * when the definition's `env` names one.
	 */
	env?: {
		languages?: string
		name?: string
	}
	id: string
	/**
	 * Meta's language codes: the definition's `languages`, in its order;
	 * without, the template's `language` (or `toWhatsAppLanguage`) of each
	 * locale. `[]` when only `env.languages` sets them.
	 */
	languages: string[]
	/** The template's name in WhatsApp Manager; `''` when only `env.name` sets it. */
	name: string
	/** The topics whose WhatsApp channel sends it, sorted. */
	topics: string[]
}

/** One alert, as the `alerts` section lists it: `{ id, level, audiences, category }`. */
export type AlertArchitectureItem = AlertArchitectureEntry

/** One topic, as the `notifications` section lists it. */
export type TopicArchitectureItem = TopicArchitectureEntry

/** The locales `I18nModule.forRoot` recorded, sorted; none when it recorded nothing. */
export function architectureLocales(): string[] {
	const registry = (
		globalThis as Record<
			symbol,
			| {
					locales?: unknown
			  }
			| undefined
		>
	)[Symbol.for('@turystack/nestjs-i18n:architecture')]
	const locales = Array.isArray(registry?.locales) ? registry.locales : []
	return [
		...new Set(
			locales.filter((locale): locale is string => typeof locale === 'string'),
		),
	].sort((a, b) => a.localeCompare(b))
}

function sorted<
	Entry extends {
		id: string
	},
>(entries: Map<string, Entry>): Entry[] {
	return [
		...entries.values(),
	].sort((a, b) => a.id.localeCompare(b.id))
}

function whatsAppLanguages(
	entry: TemplateArchitectureEntry,
	locales: readonly string[],
): string[] {
	if (entry.languages) {
		return [
			...entry.languages,
		]
	}

	if (entry.env?.languages) {
		return []
	}

	const codes: string[] = []
	for (const locale of locales) {
		try {
			const code = (entry.language ?? toWhatsAppLanguage)(locale)
			if (typeof code === 'string' && code !== '' && !codes.includes(code)) {
				codes.push(code)
			}
		} catch {
			// A mapping that refuses a locale says the template is not sent in it.
		}
	}
	return codes
}

/** The ids of the topics that send a template on a channel, sorted. */
function topicsOf(
	topics: readonly TopicArchitectureEntry[],
	channel: 'email' | 'whatsapp',
	id: string,
): string[] {
	return topics
		.filter((topic) => topic.templates[channel] === id)
		.map((topic) => topic.id)
}

/**
 * The `notifications` (topics), `emails`, `whatsapp` and `alerts`
 * sections, each only when it has an item.
 */
export function describeNotificationsArchitecture(
	_context: ArchitectureContext = {},
): ArchitectureSection[] {
	const registry = notificationsArchitectureRegistry()
	const locales = architectureLocales()
	const topics: TopicArchitectureItem[] = sorted(registry.topics).map(
		(topic) => ({
			...topic,
			channels: [
				...topic.channels,
			],
			templates: {
				...topic.templates,
			},
		}),
	)
	const emails: EmailArchitectureTemplate[] = sorted(registry.email).map(
		({ id }) => ({
			id,
			languages: [
				...locales,
			],
			topics: topicsOf(topics, 'email', id),
		}),
	)
	const whatsApp: WhatsAppArchitectureTemplate[] = sorted(
		registry.whatsapp,
	).map((entry) => ({
		category: entry.category ?? null,
		...(entry.env && {
			env: {
				...entry.env,
			},
		}),
		id: entry.id,
		languages: whatsAppLanguages(entry, locales),
		name: entry.name ?? '',
		topics: topicsOf(topics, 'whatsapp', entry.id),
	}))
	const alerts: AlertArchitectureItem[] = [
		...registry.alerts.values(),
	]
		.sort(
			(left, right) =>
				left.id.localeCompare(right.id) ||
				left.audiences.join(',').localeCompare(right.audiences.join(',')),
		)
		.map((alert) => ({
			audiences: [
				...alert.audiences,
			],
			category: alert.category,
			id: alert.id,
			level: alert.level,
		}))
	return [
		...(topics.length > 0
			? [
					{
						items: topics,
						section: 'notifications',
						source: NOTIFICATIONS_ARCHITECTURE_SOURCE,
						version: 1 as const,
					},
				]
			: []),
		...(emails.length > 0
			? [
					{
						items: emails,
						section: 'emails',
						source: NOTIFICATIONS_ARCHITECTURE_SOURCE,
						version: 1 as const,
					},
				]
			: []),
		...(whatsApp.length > 0
			? [
					{
						items: whatsApp,
						section: 'whatsapp',
						source: NOTIFICATIONS_ARCHITECTURE_SOURCE,
						version: 1 as const,
					},
				]
			: []),
		...(alerts.length > 0
			? [
					{
						items: alerts,
						section: 'alerts',
						source: NOTIFICATIONS_ARCHITECTURE_SOURCE,
						version: 1 as const,
					},
				]
			: []),
	]
}

/** Every section this package describes — the collector's entry point. */
export const describeArchitecture = describeNotificationsArchitecture

/** Empties the registry. For tests only. */
export function resetNotificationsArchitecture(): void {
	const registry = notificationsArchitectureRegistry()
	registry.alerts.clear()
	registry.email.clear()
	registry.topics.clear()
	registry.whatsapp.clear()
}
