import { EVENT_IDENTIFIER_MAX_LENGTH } from '@turystack/nestjs-events'

import type { DeliveryChannel } from '@/notifications.constants.js'
import { NotificationPayloadInvalidError } from '@/notifications.errors.js'

/**
 * The key a delivery goes once by — `<channel>:<topic>:<recipient>:<identifier>`.
 * The channel keeps an e-mail and a push of one fact apart; the recipient
 * (a user id, a push device id, or a contact's address or number) keeps the
 * people of a team apart; the identifier is the caller's fact.
 *
 * @example
 * ```ts
 * deliveryKey('email', 'custody.stay_received', 'usr_1', 'cst_1') // 'email:custody.stay_received:usr_1:cst_1'
 * ```
 */
export function deliveryKey(
	channel: DeliveryChannel,
	topic: string,
	recipient: string,
	identifier: string,
): string {
	return `${channel}:${topic}:${recipient}:${identifier}`
}

/**
 * The key of an inbox row — `<topic>:<user_id>:<identifier>`: one fact, one
 * row per person, however often the worker records it.
 */
export function inboxKey(
	topic: string,
	userId: string,
	identifier: string,
): string {
	return `${topic}:${userId}:${identifier}`
}

/**
 * The identifier a notification goes on the bus with — `<topic>:<identifier>`.
 * Every topic shares one event name, and the outbox writes a name and an
 * identifier once, ever: without the topic, the second notification of one
 * record (the refund requested, to the buyer, and created, to the team) would
 * be taken for the first one sent again, and dropped.
 */
export function requestIdentifier(topic: string, identifier: string): string {
	return `${topic}:${identifier}`
}

/**
 * The caller's identifier of the fact a notification announces
 * (`eventIdentifier(stay.custody_stay_id)`), checked: a non-blank string
 * that fits `EVENT_IDENTIFIER_MAX_LENGTH` together with the topic. The lib never makes one up — a
 * made-up one would notify a retried use-case twice.
 *
 * @throws {NotificationPayloadInvalidError} on `identifier` otherwise —
 * before anything is published.
 */
export function factIdentifier(topic: string, identifier: unknown): string {
	const usable =
		typeof identifier === 'string' &&
		identifier.trim() !== '' &&
		requestIdentifier(topic, identifier).length <= EVENT_IDENTIFIER_MAX_LENGTH

	if (!usable) {
		throw new NotificationPayloadInvalidError(topic, [
			'identifier',
		])
	}

	return identifier
}
