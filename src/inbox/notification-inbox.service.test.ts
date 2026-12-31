import { describe, expect, it } from 'vitest'

import { NotificationNotFoundError } from '@/notifications.errors.js'
import { servicesFixture } from '@/services.fixture.js'

const clock = new Date('2026-01-01T00:00:00.000Z')

async function withRows() {
	const fixture = await servicesFixture()
	const inbox = fixture.notifications.stores.inbox

	for (const [key, audience] of [
		[
			'k1',
			null,
		],
		[
			'k2',
			'member',
		],
		[
			'k3',
			'console',
		],
	] as const) {
		await inbox.record({
			actor_user_id: null,
			audience,
			category: 'custody',
			key,
			organization_id: null,
			payload: {},
			recorded_at: clock,
			topic: 'custody.stay_received',
			user_id: 'usr_ana',
			workspace_id: null,
		})
	}

	return fixture
}

describe('NotificationInboxService', () => {
	it('lists and counts the person’s rows of the audience and of every app', async () => {
		const { inbox } = await withRows()

		const page = await inbox.list({
			audience: 'member',
			limit: 10,
			page: 1,
			user_id: 'usr_ana',
		})

		expect(page.items.map((item) => item.key)).toEqual([
			'k2',
			'k1',
		])
		expect(
			await inbox.counts({
				audience: 'member',
				user_id: 'usr_ana',
			}),
		).toEqual({
			total: 2,
			unread: 2,
		})
	})

	it('answers the badge of each organization asked for', async () => {
		const { inbox } = await withRows()

		expect(
			await inbox.countsMany({
				audience: 'member',
				organization_ids: [
					'org_1',
					'org_2',
				],
				user_id: 'usr_ana',
			}),
		).toEqual([
			{
				organization_id: 'org_1',
				total: 2,
				unread: 2,
			},
			{
				organization_id: 'org_2',
				total: 2,
				unread: 2,
			},
		])
	})

	it('reads, unreads, dismisses and brings back a row at the module’s clock', async () => {
		const { inbox, notifications } = await withRows()
		const [first] = notifications.stores.inbox.records
		const item = {
			audience: 'member',
			notification_id: String(first?.notification_id),
			user_id: 'usr_ana',
		}

		expect((await inbox.markRead(item)).read_at).toEqual(clock)
		expect((await inbox.markUnread(item)).read_at).toBeNull()
		expect((await inbox.dismiss(item)).dismissed_at).toEqual(clock)
		expect((await inbox.unarchive(item)).dismissed_at).toBeNull()
	})

	it('answers 404 for another person’s row, another app’s and none, changing nothing', async () => {
		const { inbox, notifications } = await withRows()
		const consoleRow = notifications.stores.inbox.records[2]

		for (const item of [
			{
				notification_id: String(consoleRow?.notification_id),
				user_id: 'usr_bia',
			},
			{
				audience: 'member',
				notification_id: String(consoleRow?.notification_id),
				user_id: 'usr_ana',
			},
			{
				notification_id: 'missing',
				user_id: 'usr_ana',
			},
		]) {
			await expect(inbox.markRead(item)).rejects.toBeInstanceOf(
				NotificationNotFoundError,
			)
			await expect(inbox.unarchive(item)).rejects.toBeInstanceOf(
				NotificationNotFoundError,
			)
		}

		expect(consoleRow?.read_at).toBeNull()
	})

	it('marks all read and answers the badge', async () => {
		const { inbox } = await withRows()

		expect(
			await inbox.markAllRead({
				audience: 'member',
				user_id: 'usr_ana',
			}),
		).toEqual({
			total: 2,
			unread: 0,
		})
		expect(
			await inbox.counts({
				user_id: 'usr_ana',
			}),
		).toEqual({
			total: 3,
			unread: 1,
		})
	})
})
