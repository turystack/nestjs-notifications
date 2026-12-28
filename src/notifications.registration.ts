import type { Type } from '@nestjs/common'
import type { ModuleRef, ModulesContainer } from '@nestjs/core'

import { NOTIFICATIONS_RUNTIME } from '@/notifications.constants.js'

/** A provider of any module of the app, or `undefined` when none provides it. */
export function lookup<T>(
	ref: ModuleRef,
	token: symbol | Type<T>,
): T | undefined {
	try {
		return ref.get<T>(token, {
			strict: false,
		})
	} catch {
		return undefined
	}
}

/** A lookup made once, on first use: what it found — or did not — is kept. */
export function lookupOnce<T>(
	ref: ModuleRef,
	token: symbol | Type<T>,
): () => T | undefined {
	let found: T | undefined
	let done = false

	return () => {
		if (!done) {
			found = lookup(ref, token)
			done = true
		}

		return found
	}
}

/**
 * Fails the boot when two registrations land in one app — `forRoot` twice,
 * or the sender module beside the full one: the second would silently
 * replace the first one's topics.
 */
export function assertRegisteredOnce(modules: ModulesContainer): void {
	const owners = [
		...modules.values(),
	].filter((module) => module.providers.has(NOTIFICATIONS_RUNTIME))

	if (owners.length > 1) {
		throw new Error(
			`[NotificationsModule] forRoot is registered ${owners.length} times — register it once per app`,
		)
	}
}
