import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
	describeNotificationsArchitecture,
	resetNotificationsArchitecture,
} from '@/architecture.js'

import {
	defineNotificationAlert,
	defineNotificationAlertSource,
	type NotificationAlertQuery,
} from '@/alert/alert.define.js'
import { createAlertRegistry } from '@/alert/alert.registry.js'

afterEach(() => {
	resetNotificationsArchitecture()
})

const variables = z.object({
	invoice_number: z.string(),
})

const query = (): NotificationAlertQuery => ({
	getSQL: () => undefined,
})

function pastDue(overrides: Record<string, unknown> = {}) {
	return defineNotificationAlert({
		audience: 'console',
		category: 'billing',
		id: 'billing.invoice_past_due',
		level: 'critical',
		variables,
		...overrides,
	} as never)
}

describe('defineNotificationAlert', () => {
	it('freezes the kind with its defaults and records it for the architecture document', () => {
		const alert = defineNotificationAlert({
			audience: 'console',
			category: 'billing',
			id: 'billing.invoice_past_due',
			level: 'critical',
			variables,
		})

		expect(Object.isFrozen(alert)).toBe(true)
		expect(alert).toMatchObject({
			action: null,
			kind: 'notification_alert',
			permission: null,
		})
		expect(
			describeNotificationsArchitecture().find(
				(section) => section.section === 'alerts',
			)?.items,
		).toEqual([
			{
				audiences: [
					'console',
				],
				category: 'billing',
				id: 'billing.invoice_past_due',
				level: 'critical',
			},
		])
	})

	it('serves one id to several apps, and leaves the level to the rows without a default', () => {
		const alert = defineNotificationAlert({
			audiences: [
				'console',
				'management',
			],
			category: 'billing',
			id: 'billing.invoice_open',
			variables,
		})

		expect(alert.audiences).toEqual([
			'console',
			'management',
		])
		expect(Object.isFrozen(alert.audiences)).toBe(true)
		expect(alert.level).toBeNull()
		expect(
			describeNotificationsArchitecture().find(
				(section) => section.section === 'alerts',
			)?.items,
		).toEqual([
			{
				audiences: [
					'console',
					'management',
				],
				category: 'billing',
				id: 'billing.invoice_open',
				level: null,
			},
		])
	})

	it('refuses what it cannot serve', () => {
		const refusals: [
			Record<string, unknown>,
			RegExp,
		][] = [
			[
				{
					id: 'PastDue',
				},
				/lowercase and dot-separated/,
			],
			[
				{
					category: 'Billing',
				},
				/category 'Billing' must be lowercase/,
			],
			[
				{
					audience: 'Console',
				},
				/audience 'Console' must be lowercase/,
			],
			[
				{
					audiences: [
						'console',
					],
				},
				/audience or audiences, not both/,
			],
			[
				{
					audience: undefined,
					audiences: [],
				},
				/must list at least one app/,
			],
			[
				{
					audience: undefined,
					audiences: [
						'console',
						'Management',
					],
				},
				/audience 'Management' must be lowercase/,
			],
			[
				{
					audience: undefined,
					audiences: [
						'console',
						'console',
					],
				},
				/lists the audience 'console' twice/,
			],
			[
				{
					level: 'urgent',
				},
				/critical, warning or info/,
			],
			[
				{
					permission: 'invoice',
				},
				/`subject:action` key/,
			],
			[
				{
					variables: {},
				},
				/variables must be a zod schema/,
			],
			[
				{
					action: {
						kind: '',
						to: () => '/',
					},
				},
				/action must be \{ kind, to\(alert\) \}/,
			],
		]

		for (const [overrides, message] of refusals) {
			expect(() => pastDue(overrides)).toThrow(message)
		}
	})
})

describe('defineNotificationAlertSource', () => {
	it('names itself by its alerts unless given an id', () => {
		const alert = pastDue()
		const trial = pastDue({
			id: 'billing.trial_ending',
		})

		expect(
			defineNotificationAlertSource({
				alerts: [
					alert,
					trial,
				],
				query,
			}).id,
		).toBe('billing.invoice_past_due+billing.trial_ending')
		expect(
			defineNotificationAlertSource({
				alerts: [
					alert,
				],
				id: 'billing',
				query,
			}),
		).toMatchObject({
			id: 'billing',
			kind: 'notification_alert_source',
		})
	})

	it('refuses no alert, an entry that is no alert, an alert twice, or no query', () => {
		const alert = pastDue()

		expect(() =>
			defineNotificationAlertSource({
				alerts: [],
				id: 'billing',
				query,
			}),
		).toThrow(/lists no alert/)
		expect(() =>
			defineNotificationAlertSource({
				alerts: [
					{
						id: 'x.y',
					} as never,
				],
				query,
			}),
		).toThrow(/not declared with defineNotificationAlert/)
		expect(() =>
			defineNotificationAlertSource({
				alerts: [
					alert,
					alert,
				],
				query,
			}),
		).toThrow(/twice/)
		expect(() =>
			defineNotificationAlertSource({
				alerts: [
					alert,
				],
				query: 'select 1' as never,
			}),
		).toThrow(/query must be/)
	})
})

describe('one id, several definitions', () => {
	function teamAndMember() {
		const team = pastDue({
			audience: undefined,
			audiences: [
				'console',
				'management',
			],
		})
		const member = pastDue({
			audience: 'member',
			variables: z.object({
				organization_name: z.string(),
			}),
		})

		return {
			member,
			team,
		}
	}

	it('lets the team’s and the person’s definitions share an id, in one source or two, and records both', () => {
		const { member, team } = teamAndMember()
		const registry = createAlertRegistry([
			defineNotificationAlertSource({
				alerts: [
					team,
					member,
				],
				id: 'billing',
				query,
			}),
		])

		expect(registry.alert('billing.invoice_past_due', 'console')).toBe(team)
		expect(registry.alert('billing.invoice_past_due', 'management')).toBe(team)
		expect(registry.alert('billing.invoice_past_due', 'member')).toBe(member)
		expect(registry.alerts()).toEqual([
			team,
			member,
		])
		expect(
			describeNotificationsArchitecture()
				.find((section) => section.section === 'alerts')
				?.items.map(
					(item) =>
						(
							item as unknown as {
								audiences: string[]
							}
						).audiences,
				),
		).toEqual([
			[
				'console',
				'management',
			],
			[
				'member',
			],
		])
		expect(() =>
			createAlertRegistry([
				defineNotificationAlertSource({
					alerts: [
						team,
					],
					id: 'billing',
					query,
				}),
				defineNotificationAlertSource({
					alerts: [
						member,
					],
					id: 'billing-member',
					query,
				}),
			]),
		).not.toThrow()
	})

	it('refuses two definitions serving one id to the same app', () => {
		const { team } = teamAndMember()
		const management = pastDue({
			audience: 'management',
		})

		expect(() =>
			defineNotificationAlertSource({
				alerts: [
					team,
					management,
				],
				id: 'billing',
				query,
			}),
		).toThrow(
			/serves 'billing.invoice_past_due' to 'management' twice — an id is unique per audience/,
		)
	})
})

describe('createAlertRegistry', () => {
	it('indexes the sources and their alerts, a source listed twice once', () => {
		const alert = pastDue()
		const source = defineNotificationAlertSource({
			alerts: [
				alert,
			],
			id: 'billing',
			query,
		})
		const registry = createAlertRegistry([
			source,
			source,
		])

		expect(registry.sources()).toEqual([
			source,
		])
		expect(registry.alert('billing.invoice_past_due', 'console')).toBe(alert)
		expect(registry.alert('billing.invoice_past_due', 'member')).toBeUndefined()
		expect(registry.alerts()).toEqual([
			alert,
		])
	})

	it('refuses an alert in two sources, two alerts or two sources of one id, and what is no source', () => {
		const alert = pastDue()
		const sourceOf = (
			id: string,
			alerts = [
				alert,
			],
		) =>
			defineNotificationAlertSource({
				alerts,
				id,
				query,
			})

		expect(() =>
			createAlertRegistry([
				sourceOf('billing'),
				sourceOf('account'),
			]),
		).toThrow(/sits in two sources, 'billing' and 'account'/)
		expect(() =>
			createAlertRegistry([
				sourceOf('billing'),
				sourceOf('account', [
					pastDue(),
				]),
			]),
		).toThrow(
			/two alerts serve the id 'billing.invoice_past_due' to 'console' — an id is unique per audience/,
		)
		expect(() =>
			createAlertRegistry([
				sourceOf('billing'),
				sourceOf('billing', [
					pastDue({
						id: 'billing.trial_ending',
					}),
				]),
			]),
		).toThrow(/two alert sources are named 'billing'/)
		expect(() =>
			createAlertRegistry([
				alert as never,
			]),
		).toThrow(/not declared with defineNotificationAlertSource/)
	})
})
