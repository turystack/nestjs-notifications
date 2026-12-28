import type {
	NotificationRequestContact,
	NotificationRequestRecipients,
} from '@/notification.event.js'
import {
	NotificationPayloadInvalidError,
	NotificationRecipientsInvalidError,
} from '@/notifications.errors.js'

import { isRecipientGroup } from '@/recipients/recipients.define.js'
import type { AnyTopic } from '@/topic/topic.define.js'
import { safeParse } from '@/topic/topic.parse.js'
import { toWhatsAppNumber } from '@/whatsapp/whatsapp.phone.js'

/** One mailbox: something before and after a single `@`, no spaces. */
const MAILBOX = /^[^\s@]+@[^\s@]+$/

/** A plain object — what a recipient entry is. */
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A non-blank string, trimmed; `undefined` otherwise. */
function text(value: unknown): string | undefined {
	if (typeof value !== 'string') {
		return undefined
	}

	const trimmed = value.trim()

	return trimmed === '' ? undefined : trimmed
}

/** `ana@acme.com` of `'Ana <ana@acme.com>'`, when it is one mailbox. */
function mailbox(value: string): string | undefined {
	const bare = /<([^>]*)>/.exec(value)?.[1]?.trim() ?? value

	return MAILBOX.test(bare) ? value : undefined
}

function contactOf(
	topic: string,
	entry: Record<string, unknown>,
): NotificationRequestContact {
	const locale = text(entry.locale)

	if (!locale) {
		throw new NotificationRecipientsInvalidError(topic, 'locale')
	}

	const rawEmail = entry.email
	const rawPhone = entry.phone

	if (rawEmail === undefined && rawPhone === undefined) {
		throw new NotificationRecipientsInvalidError(topic, 'shape')
	}

	let email: string | null = null
	let phone: string | null = null

	if (rawEmail !== undefined) {
		const trimmed = text(rawEmail)
		const address = trimmed === undefined ? undefined : mailbox(trimmed)

		if (address === undefined) {
			throw new NotificationRecipientsInvalidError(topic, 'email')
		}

		email = address
	}

	if (rawPhone !== undefined) {
		const digits = toWhatsAppNumber(rawPhone)

		if (digits === undefined) {
			throw new NotificationRecipientsInvalidError(topic, 'phone')
		}

		phone = digits
	}

	return {
		email,
		locale,
		phone,
	}
}

/** What {@link normalizeRecipients} reads of a `send`. */
export type RecipientsInput = {
	recipient_contacts?: unknown
	recipient_user_ids?: unknown
	recipients_input?: unknown
}

/** The ids of the send's scope, already checked by `send`. */
type Scope = {
	organization_id: string | null
	workspace_id: string | null
}

/** The people and contacts of a `'listed'` topic, each person once. */
function listedOf(
	topic: string,
	input: RecipientsInput,
): NotificationRequestRecipients {
	const rawUserIds = input.recipient_user_ids ?? []
	const rawContacts = input.recipient_contacts ?? []

	if (!Array.isArray(rawUserIds)) {
		throw new NotificationRecipientsInvalidError(topic, 'user_id')
	}

	if (!Array.isArray(rawContacts)) {
		throw new NotificationRecipientsInvalidError(topic, 'shape')
	}

	if (rawUserIds.length === 0 && rawContacts.length === 0) {
		throw new NotificationRecipientsInvalidError(topic, 'empty')
	}

	const userIds = new Set<string>()

	for (const rawUserId of rawUserIds) {
		const userId = text(rawUserId)

		if (!userId) {
			throw new NotificationRecipientsInvalidError(topic, 'user_id')
		}

		userIds.add(userId)
	}

	const contacts = rawContacts.map((entry: unknown) => {
		if (!isRecord(entry)) {
			throw new NotificationRecipientsInvalidError(topic, 'shape')
		}

		return contactOf(topic, entry)
	})

	return {
		contacts,
		kind: 'people',
		user_ids: [
			...userIds,
		],
	}
}

/**
 * The recipients of a `send`, as the topic declares them, checked and put
 * in their wire shape: a team names the send's workspace, else its
 * organization (the worker resolves it); a group carries its input, parsed
 * by the group's schema here so a bad one fails the use-case, not the
 * worker; a listed topic's people and contacts become two lists, a person
 * named twice only once. A field of another form is refused — the topic
 * alone says who it goes to. Throws before anything is published, naming
 * what is wrong — never the value.
 *
 * @throws {NotificationRecipientsInvalidError | NotificationPayloadInvalidError}
 */
export function normalizeRecipients(
	topic: AnyTopic,
	input: RecipientsInput,
	scope: Scope,
): NotificationRequestRecipients {
	const { recipients } = topic
	const listed =
		input.recipient_user_ids !== undefined ||
		input.recipient_contacts !== undefined

	if (recipients !== 'listed' && listed) {
		throw new NotificationRecipientsInvalidError(topic.id, 'listed_only')
	}

	if (!isRecipientGroup(recipients) && input.recipients_input !== undefined) {
		throw new NotificationRecipientsInvalidError(topic.id, 'group_only')
	}

	if (recipients === 'listed') {
		return listedOf(topic.id, input)
	}

	if (recipients === 'team') {
		if (scope.workspace_id !== null) {
			return {
				kind: 'workspace',
				workspace_id: scope.workspace_id,
			}
		}

		if (scope.organization_id !== null) {
			return {
				kind: 'organization',
				organization_id: scope.organization_id,
			}
		}

		throw new NotificationRecipientsInvalidError(topic.id, 'team_scope')
	}

	if (isRecipientGroup(recipients)) {
		if (!isRecord(input.recipients_input)) {
			throw new NotificationRecipientsInvalidError(topic.id, 'recipients_input')
		}

		try {
			safeParse(topic.id, recipients.input, input.recipients_input)
		} catch (error) {
			if (error instanceof NotificationPayloadInvalidError) {
				throw new NotificationPayloadInvalidError(
					topic.id,
					error.paths.map((path) => `recipients_input.${path}`),
					typeof error.cause === 'string' ? error.cause : undefined,
				)
			}

			throw error
		}

		// The input as the caller passed it, as the payload: the worker parses
		// the same schema, so a transform runs there once.
		return {
			group: recipients.id,
			input: input.recipients_input,
			kind: 'group',
		}
	}

	// A realtime-only topic has none, and `send` never gets here with one.
	throw new NotificationRecipientsInvalidError(topic.id, 'realtime_only')
}
