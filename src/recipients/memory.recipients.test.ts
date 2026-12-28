import { describe, expect, it } from 'vitest'

import { ana, bia, carl, fixtureDirectory } from '@/notifications.fixture.js'

import { MemoryNotificationRecipients } from '@/recipients/memory.recipients.js'

describe('MemoryNotificationRecipients', () => {
	it('finds the people it knows, leaving out the others', async () => {
		const recipients = new MemoryNotificationRecipients(fixtureDirectory)

		expect(
			await recipients.findUsers({
				user_ids: [
					bia.user_id,
					'usr_gone',
					ana.user_id,
				],
			}),
		).toEqual([
			bia,
			ana,
		])
	})

	it('resolves the teams of an organization and a workspace', async () => {
		const recipients = new MemoryNotificationRecipients(fixtureDirectory)

		expect(
			await recipients.findOrganizationTeam({
				organization_id: 'org_1',
				permission: null,
			}),
		).toEqual([
			ana,
			bia,
		])
		expect(
			await recipients.findWorkspaceTeam({
				permission: null,
				workspace_id: 'wsp_1',
			}),
		).toEqual([
			bia,
			carl,
		])
		expect(
			await recipients.findOrganizationTeam({
				organization_id: 'org_unknown',
				permission: null,
			}),
		).toEqual([])
		expect(
			await recipients.findWorkspaceTeam({
				permission: null,
				workspace_id: 'wsp_unknown',
			}),
		).toEqual([])
	})

	it('narrows a team to who holds the permission, and answers who owns it apart', async () => {
		const recipients = new MemoryNotificationRecipients({
			...fixtureDirectory,
			owners: {
				org_1: [
					ana.user_id,
				],
			},
			permissions: {
				[bia.user_id]: [
					'console:payout.read',
				],
			},
		})

		expect(
			await recipients.findOrganizationTeam({
				organization_id: 'org_1',
				permission: 'console:payout.read',
			}),
		).toEqual([
			bia,
		])
		expect(
			await recipients.findWorkspaceTeam({
				permission: 'console:invoice.read',
				workspace_id: 'wsp_1',
			}),
		).toEqual([])
		expect(
			await recipients.findTeamOwners({
				organization_id: 'org_1',
				workspace_id: 'wsp_1',
			}),
		).toEqual([
			ana,
		])
		expect(
			await recipients.findTeamOwners({
				organization_id: null,
				workspace_id: 'wsp_1',
			}),
		).toEqual([])
	})

	it('starts empty and learns a person added later', async () => {
		const recipients = new MemoryNotificationRecipients()

		expect(
			await recipients.findUsers({
				user_ids: [
					ana.user_id,
				],
			}),
		).toEqual([])

		recipients.addUser(ana)

		expect(
			await recipients.findUsers({
				user_ids: [
					ana.user_id,
				],
			}),
		).toEqual([
			ana,
		])
	})
})
