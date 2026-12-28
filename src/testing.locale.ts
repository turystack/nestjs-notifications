/*
 * The locale resolution of `I18nService.resolve` (`@turystack/nestjs-i18n`,
 * built on `parseAcceptLanguage` + `resolveLocale` from `@turystack/i18n`),
 * replicated for the testing double. A copy and not an import: the lib does
 * not depend on `@turystack/i18n`, and a test whose fake resolved `pt-BR`
 * differently from production would check the wrong language in silence.
 * `testing.test.tsx` pins the cases the two must agree on.
 */

const QUALITY = /^q=(0(\.\d{0,3})?|1(\.0{0,3})?)$/i

/** Trimmed, lower case, `-` between subtags: `pt_BR` → `pt-br`. */
function normalize(tag: string): string {
	return tag.trim().replaceAll('_', '-').toLowerCase()
}

function languageOf(tag: string): string {
	return normalize(tag).split('-')[0] ?? ''
}

/** The tags of an `Accept-Language` value, best first; a single tag is itself. */
function parseAcceptLanguage(header: string): string[] {
	const entries: {
		order: number
		quality: number
		tag: string
	}[] = []

	for (const [order, part] of header.split(',').entries()) {
		const [rawTag = '', ...parameters] = part.split(';')
		const tag = rawTag.trim()

		if (tag === '' || tag === '*') {
			continue
		}

		const weights = parameters
			.map((value) => value.trim())
			.filter((parameter) => /^q\s*=/i.test(parameter))
		let valid = weights.length === 0

		if (weights.length === 1) {
			valid = QUALITY.test(weights[0] ?? '')
		}
		const quality = weights.length === 1 ? Number(weights[0]?.slice(2)) : 1

		if (valid && quality > 0) {
			entries.push({
				order,
				quality,
				tag,
			})
		}
	}

	return entries
		.sort(
			(left, right) => right.quality - left.quality || left.order - right.order,
		)
		.map((entry) => entry.tag)
}

/** Same tag, then subtags dropped from the right, then a same-language sibling. */
function matchLocale(
	candidate: string,
	supported: readonly string[],
): string | undefined {
	const wanted = normalize(candidate)

	if (wanted === '' || wanted === '*') {
		return undefined
	}

	const normalized = supported.map(normalize)
	const subtags = wanted.split('-')

	for (let length = subtags.length; length > 0; length -= 1) {
		const index = normalized.indexOf(subtags.slice(0, length).join('-'))

		if (index >= 0) {
			return supported[index]
		}
	}

	const language = languageOf(wanted)
	const sibling = normalized.findIndex((tag) => languageOf(tag) === language)

	return sibling >= 0 ? supported[sibling] : undefined
}

/**
 * The supported locale for `locale` — a tag or an `Accept-Language` value —
 * spelled as `supported` spells it, or `fallback`.
 */
export function resolveTestingLocale(
	locale: string | null | undefined,
	supported: readonly string[],
	fallback: string,
): string {
	for (const candidate of locale ? parseAcceptLanguage(locale) : []) {
		const match = matchLocale(candidate, supported)

		if (match !== undefined) {
			return match
		}
	}

	return fallback
}
