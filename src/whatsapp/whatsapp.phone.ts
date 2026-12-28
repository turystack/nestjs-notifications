/**
 * An international number, E.164: a country code that never starts with 0,
 * then the national number — 8 to 15 digits in all.
 */
const E164_DIGITS = /^[1-9]\d{7,14}$/

/** What a caller may write between the digits: spaces, dashes, dots, parentheses. */
const SEPARATORS = /[\s\-.()]/g

/**
 * The WhatsApp recipient as Meta's Cloud API takes it — the digits of an
 * E.164 number, without the `+`: `'+55 (11) 98765-4321'` → `'5511987654321'`.
 * `undefined` when what is left is not 8 to 15 digits starting with 1–9 (a
 * local number without its country code, letters, an empty string).
 */
export function toWhatsAppNumber(value: unknown): string | undefined {
	if (typeof value !== 'string') {
		return undefined
	}

	const digits = value.trim().replace(SEPARATORS, '').replace(/^\+/, '')
	const valid = E164_DIGITS.test(digits)

	return valid ? digits : undefined
}
