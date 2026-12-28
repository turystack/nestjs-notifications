import type { TemplateChannel } from '@/notifications.constants.js'
import type { AnyNotificationTemplate } from '@/notifications.types.js'

import type { AnyEmailTemplate } from '@/email/email.define.js'
import type { AnyWhatsAppTemplate } from '@/whatsapp/whatsapp.define.js'

/** Templates by channel and id — what `forRoot({ templates })` builds at boot. */
export type TemplateRegistry = {
	get(channel: 'email', id: string): AnyEmailTemplate | undefined
	get(channel: 'whatsapp', id: string): AnyWhatsAppTemplate | undefined
	get(channel: TemplateChannel, id: string): AnyNotificationTemplate | undefined
}

const CHANNELS: readonly string[] = [
	'email',
	'whatsapp',
]

/**
 * Indexes the templates by channel and id. An e-mail and a WhatsApp
 * template may share an id (`iam.code` on both): the request names its
 * channel.
 *
 * @throws {Error} when two templates of one channel share an id — the
 * worker could not tell which one a request names — or a template has no
 * channel (not built by `defineEmail` / `defineWhatsApp`).
 */
export function createTemplateRegistry(
	templates: readonly AnyNotificationTemplate[],
): TemplateRegistry {
	const registry = new Map<string, AnyNotificationTemplate>()

	for (const template of templates) {
		const knownChannel = CHANNELS.includes(
			(
				template as {
					channel?: string
				}
			)?.channel ?? '',
		)

		if (!knownChannel) {
			throw new Error(
				`[NotificationsModule] template '${String(template?.id)}' has no channel — declare it with defineEmail or defineWhatsApp`,
			)
		}

		const key = `${template.channel}:${template.id}`
		const existing = registry.get(key)

		if (existing && existing !== template) {
			throw new Error(
				`[NotificationsModule] two ${template.channel} templates share the id '${template.id}' — ids must be unique per channel`,
			)
		}

		registry.set(key, template)
	}

	return {
		get: ((channel: TemplateChannel, id: string) =>
			registry.get(`${channel}:${id}`)) as TemplateRegistry['get'],
	}
}
