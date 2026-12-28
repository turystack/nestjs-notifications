import type { EmailAddresses } from '@/email/email.types.js'

/** One address or several, as a trimmed list without empty entries. */
export function toAddressList(value: EmailAddresses | undefined): string[] {
	if (value === undefined) {
		return []
	}

	const list =
		typeof value === 'string'
			? [
					value,
				]
			: [
					...value,
				]

	return list
		.map((address) => address.trim())
		.filter((address) => address.length > 0)
}

/**
 * The distinct recipient domains, lowercased — logged beside the addresses,
 * enough to spot a provider rejecting one domain. `Ana <ana@Acme.com>` gives
 * `acme.com`.
 */
export function recipientDomains(
	...lists: readonly (readonly string[])[]
): string[] {
	const domains = new Set<string>()

	for (const list of lists) {
		for (const address of list) {
			// The angle-bracket address when there is one, comments dropped.
			const bare = address.replace(/\([^)]*\)/g, '')
			const mailbox = /<([^>]*)>/.exec(bare)?.[1] ?? bare
			const at = mailbox.lastIndexOf('@')

			if (at === -1) {
				continue
			}

			// Up to the first character a hostname cannot hold: `>`, a space, an
			// RFC 5322 comment — `ana@acme.com (Ana Silva)` must log `acme.com`.
			const domain = /^[a-z0-9.-]+/
				.exec(
					mailbox
						.slice(at + 1)
						.trim()
						.toLowerCase(),
				)?.[0]
				?.replace(/\.+$/, '')

			if (domain) {
				domains.add(domain)
			}
		}
	}

	return [
		...domains,
	].sort()
}

/** Printable ASCII but the colon: what a header name may hold. */
const HEADER_NAME = /^[!-9;-~]+$/
/** Printable ASCII and the space: what a header value may hold — never a line break. */
const HEADER_VALUE = /^[ -~]*$/
/** SES's limit on a header's name and value together. */
const HEADER_MAX_LENGTH = 996

/**
 * The extra headers of one message, checked: a name of printable ASCII
 * without a colon, a value of printable ASCII (no line break, so no header
 * is injected), both at most 996 characters together. Never quotes the
 * value, which may carry what the message carries.
 *
 * @throws {Error} on the first header that breaks a rule.
 */
export function checkedHeaders(
	headers: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, string>> {
	const entries = Object.entries(headers ?? {})

	for (const [name, value] of entries) {
		const validName = HEADER_NAME.test(name)
		const validValue = typeof value === 'string' && HEADER_VALUE.test(value)
		const fits = name.length + (value?.length ?? 0) <= HEADER_MAX_LENGTH

		if (!validName || !validValue || !fits) {
			throw new Error(
				`[ChannelService] header '${validName ? name : '?'}' must be printable ASCII, its name without a colon, at most ${HEADER_MAX_LENGTH} characters with its value`,
			)
		}
	}

	return Object.fromEntries(entries)
}
