import type { z } from 'zod'

import { NotificationPayloadInvalidError } from '@/notifications.errors.js'

/** A path segment safe to log: an identifier or an index, else `*`. */
export function safeSegment(segment: PropertyKey): string {
	if (typeof segment === 'number') {
		return String(segment)
	}

	if (typeof segment !== 'string') {
		return '*'
	}

	const identifier = /^[A-Za-z_$][\w$]{0,63}$/.test(segment)

	return identifier ? segment : '*'
}

/** The name of a thrown value, never its message (which may quote a secret). */
function nameOf(error: unknown): string {
	const name = (
		error as
			| {
					name?: unknown
			  }
			| undefined
	)?.name

	return typeof name === 'string' && name !== '' ? name : 'Error'
}

/**
 * A topic's payload parsed by a schema; a failure names the failing paths,
 * never the values — a payload can carry a secret.
 *
 * @throws {NotificationPayloadInvalidError}
 */
export function safeParse(
	topic: string,
	schema: z.ZodType,
	value: unknown,
): unknown {
	let result: ReturnType<typeof schema.safeParse>

	try {
		result = schema.safeParse(value)
	} catch (error) {
		// A refine or transform that throws escapes safeParse; its message may
		// quote a value, so only its name survives.
		throw new NotificationPayloadInvalidError(topic, [], nameOf(error))
	}

	if (!result.success) {
		throw new NotificationPayloadInvalidError(
			topic,
			result.error.issues.map((issue) =>
				issue.path.length > 0
					? issue.path.map(safeSegment).join('.')
					: '(root)',
			),
		)
	}

	return result.data
}
