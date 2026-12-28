/** `iam.invite`, `billing.invoice_paid`: lowercase segments joined by dots. */
const ID_PATTERN = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/

/**
 * Checks a topic or template id: lowercase and dot-separated, domain first.
 * The id is its identity on the wire — the worker finds a topic by id, a
 * template by channel and id — so a bad one fails at import, never in the
 * queue.
 *
 * @throws {Error} naming the definer (`defineTopic`, `defineEmail`,
 * `defineWhatsApp`).
 */
export function assertDefinitionId(definer: string, id: unknown): void {
	const validId = typeof id === 'string' && ID_PATTERN.test(id)

	if (!validId) {
		throw new Error(
			`[${definer}] id '${String(id)}' must be lowercase and dot-separated, domain first — e.g. 'iam.invite'`,
		)
	}
}

/**
 * The architecture document's registry: one summary per template `define*`
 * declared in this process, by channel and id — on `globalThis` under a
 * `Symbol.for` key, so every copy of this package writes to the same one.
 * Plain data, except a WhatsApp template's own `language` mapping, kept to
 * turn the app's locales into Meta's codes when `./architecture` describes
 * it (never written out). Recording never throws.
 */
export type TemplateArchitectureEntry = {
	/** Meta's category, when the definer says it: `defineWhatsAppAuthentication`. */
	category?: 'authentication'
	id: string
	/** The variables that set a WhatsApp template's name and languages per environment. */
	env?: {
		languages?: string
		name?: string
	}
	/** Internal: a WhatsApp template's locale → language code. */
	language?: (locale: string) => string
	/** A WhatsApp template's languages, as written in its definition. */
	languages?: string[]
	/** The template's name in WhatsApp Manager. */
	name?: string
}

/**
 * One topic as `defineTopic` declared it: what the architecture document
 * lists — never its payload schema or its push text.
 */
export type TopicArchitectureEntry = {
	/** The app that shows it; `null` when every app does. */
	audience: string | null
	category: string
	/** The channels it declares, in the order of `NOTIFICATION_CHANNELS`, then `realtime`. */
	channels: string[]
	/**
	 * `'queued'` — `send` publishes `NotificationRequested` and the worker
	 * delivers; `'realtime-only'` — the topic's only channel is `realtime`,
	 * and `send` publishes it to the people's channels itself.
	 */
	delivery: 'queued' | 'realtime-only'
	id: string
	mandatory: boolean
	/** The key a `'team'` topic's member must hold; `null` when it asks for none. */
	permission: string | null
	/**
	 * Who it goes to: `'team'`, `'listed'` or the id of its recipient group;
	 * `null` on a realtime-only topic.
	 */
	recipients: string | null
	/** The templates of its e-mail and WhatsApp channels, by id. */
	templates: {
		email?: string
		whatsapp?: string
	}
}

/**
 * One alert as `defineNotificationAlert` declared it: what the
 * architecture document lists — never its variables schema or its resolve.
 */
export type AlertArchitectureEntry = {
	/** The apps that show it, each answered the same id. */
	audiences: string[]
	category: string
	id: string
	/** The level of a row that carries none; `null`: each row carries its own. */
	level: 'critical' | 'info' | 'warning' | null
}

export type NotificationsArchitectureRegistry = {
	alerts: Map<string, AlertArchitectureEntry>
	email: Map<string, TemplateArchitectureEntry>
	topics: Map<string, TopicArchitectureEntry>
	whatsapp: Map<string, TemplateArchitectureEntry>
}

const ARCHITECTURE_REGISTRY = Symbol.for(
	'@turystack/nestjs-notifications:architecture',
)

export function notificationsArchitectureRegistry(): NotificationsArchitectureRegistry {
	const scope = globalThis as Record<
		symbol,
		NotificationsArchitectureRegistry | undefined
	>
	scope[ARCHITECTURE_REGISTRY] ??= {
		alerts: new Map(),
		email: new Map(),
		topics: new Map(),
		whatsapp: new Map(),
	}
	// A registry an earlier copy of the lib made has no alerts yet.
	scope[ARCHITECTURE_REGISTRY].alerts ??= new Map()
	return scope[ARCHITECTURE_REGISTRY]
}

/**
 * Records a template: `replace` starts its entry over (the base definers),
 * otherwise the fields join the entry already there (the authentication
 * definer, which calls the base definer first).
 */
export function recordTemplateArchitecture(
	channel: 'email' | 'whatsapp',
	entry: TemplateArchitectureEntry,
	replace = false,
): void {
	try {
		const entries = notificationsArchitectureRegistry()[channel]
		const current = replace ? undefined : entries.get(entry.id)
		entries.set(entry.id, {
			...current,
			...entry,
		})
	} catch {
		// Describing is a side note of the definition, never its failure.
	}
}

/** Records a topic, replacing an entry of the same id. Never throws. */
export function recordTopicArchitecture(entry: TopicArchitectureEntry): void {
	try {
		notificationsArchitectureRegistry().topics.set(entry.id, entry)
	} catch {
		// Describing is a side note of the definition, never its failure.
	}
}

/**
 * Records an alert, replacing an entry of the same id and apps — an id is
 * unique per app, so the team's and the person's are two entries. Never
 * throws.
 */
export function recordAlertArchitecture(entry: AlertArchitectureEntry): void {
	try {
		notificationsArchitectureRegistry().alerts.set(
			`${entry.id} ${entry.audiences.join(',')}`,
			entry,
		)
	} catch {
		// Describing is a side note of the definition, never its failure.
	}
}
