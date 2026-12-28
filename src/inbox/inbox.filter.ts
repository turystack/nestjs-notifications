import type {
	NotificationInboxCategories,
	NotificationInboxFilter,
	NotificationInboxInstants,
	NotificationInboxRecord,
	NotificationInboxSearch,
} from '@/inbox/inbox.store.js'

/**
 * A whole value that is a prefixed id (`usr_…`, `inv_…`: `<prefix>_` and 24
 * base62 characters), as the source of a regular expression JavaScript and
 * PostgreSQL read alike. The search skips such a value: nobody types it.
 */
export const PAYLOAD_ID_PATTERN = '^[a-z]{2,4}_[0-9A-Za-z]{24}$'

const PAYLOAD_ID = new RegExp(PAYLOAD_ID_PATTERN, 'u')

/** Whether the list lets a category through; unset, any. */
export function admitsCategory(
	categories: NotificationInboxCategories | undefined,
	category: string,
): boolean {
	switch (categories?.operator) {
		case 'empty':
			return false
		case 'in':
			return categories.values.includes(category)
		case 'not_in':
			return !categories.values.includes(category)
		default:
			return true
	}
}

function admitsInstant(
	instants: NotificationInboxInstants | undefined,
	instant: Date,
): boolean {
	if (instants?.operator !== 'range') {
		return instants?.operator !== 'empty'
	}

	const { greaterThan, greaterThanOrEqual, lessThan, lessThanOrEqual } =
		instants

	return (
		(greaterThan === undefined || instant > greaterThan) &&
		(greaterThanOrEqual === undefined || instant >= greaterThanOrEqual) &&
		(lessThan === undefined || instant < lessThan) &&
		(lessThanOrEqual === undefined || instant <= lessThanOrEqual)
	)
}

/** Every text among a payload's values, at any depth; never a key. */
function textsOf(value: unknown): string[] {
	if (typeof value === 'string') {
		return [
			value,
		]
	}

	return typeof value === 'object' && value !== null
		? Object.values(value).flatMap(textsOf)
		: []
}

/**
 * As `searchCondition` compares the languages of Europe: neither the case nor
 * the accents count. Outside its letters (`ế`, `й`) this one matches more.
 */
function plain(text: string): string {
	return text
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
}

function admitsPayload(
	search: NotificationInboxSearch | undefined,
	payload: Readonly<Record<string, unknown>>,
): boolean {
	if (!search) {
		return true
	}

	const term = plain(search.term)

	return textsOf(payload)
		.filter((text) => !PAYLOAD_ID.test(text))
		.map(plain)
		.some((text) => {
			switch (search.mode) {
				case 'exact':
					return text === term
				case 'starts_with':
					return text.startsWith(term)
				default:
					return text.includes(term)
			}
		})
}

/** Whether a row passes the filters of the list and of the counts. */
export function matchesFilter(
	record: NotificationInboxRecord,
	filter: NotificationInboxFilter,
): boolean {
	return (
		admitsCategory(filter.category, record.category) &&
		admitsInstant(filter.created_at, record.created_at) &&
		admitsPayload(filter.search, record.payload)
	)
}
