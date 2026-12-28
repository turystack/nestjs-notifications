import type { TemplateChannel } from '@/notifications.constants.js'

/**
 * What a use-case asked to send, as `printInMemoryMessages` shows it: the
 * channel, the template, the recipients, the locale and the properties it
 * passed — the input, never the rendered message.
 */
export type PrintedMessage = {
	bcc?: readonly string[]
	cc?: readonly string[]
	channel: TemplateChannel
	/** The locale the caller passed. */
	locale: string
	/** The in-memory transport's id: `memory-3`. */
	messageId?: string
	/** The properties as the caller passed them. */
	properties: unknown
	/** Template id. */
	template: string
	/** Addresses for an e-mail, the number for WhatsApp. */
	to: readonly string[]
}

function propertyValue(value: unknown): string {
	return typeof value === 'string' ? value : JSON.stringify(value)
}

/**
 * One request as a plain-text block for a developer's terminal: a header
 * line (channel, template, locale, id), the recipients, then one
 * `key: value` line per property — where a code or a link reads as the
 * use-case passed it. Never logged: the properties can carry a secret
 * (the sign-in code, an invitation link's token).
 */
export function formatPrintedMessage(message: PrintedMessage): string {
	const isRecord =
		typeof message.properties === 'object' &&
		message.properties !== null &&
		!Array.isArray(message.properties)
	const properties = isRecord
		? Object.entries(message.properties as Record<string, unknown>).map(
				([key, value]) => `${key}: ${propertyValue(value)}`,
			)
		: [
				`properties: ${propertyValue(message.properties)}`,
			]
	const header = [
		`${message.channel} kept in memory`,
		message.template,
		message.locale,
		...(message.messageId
			? [
					message.messageId,
				]
			: []),
	].join(' · ')
	const cc = message.cc ?? []
	const bcc = message.bcc ?? []
	const lines = [
		`To: ${message.to.join(', ')}`,
		...(cc.length > 0
			? [
					`Cc: ${cc.join(', ')}`,
				]
			: []),
		...(bcc.length > 0
			? [
					`Bcc: ${bcc.join(', ')}`,
				]
			: []),
		...properties,
	]

	return [
		`┌ ${header}`,
		...lines.map((line) => `│ ${line}`),
		'└',
		'',
	].join('\n')
}

/**
 * Writes the block to stdout, not through the logger: the logger folds the
 * block into one JSON line, which a developer cannot read here.
 */
export function printMessage(message: PrintedMessage): void {
	process.stdout.write(formatPrintedMessage(message))
}
