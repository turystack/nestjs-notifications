import { describe, expect, it } from 'vitest'

import {
	NotificationRequested,
	notificationRequestSchema,
} from '@/notification.event.js'

const request = {
	identifier: 'cst_1',
	payload: {
		gear_name: 'Bike',
	},
	recipients: {
		contacts: [
			{
				email: null,
				locale: 'en',
				phone: '5511987654321',
			},
		],
		kind: 'people',
		user_ids: [
			'usr_1',
		],
	},
	topic: 'custody.stay_received',
	workspace_id: null,
}

describe('NotificationRequested', () => {
	it('is the one event of every notification', () => {
		expect(NotificationRequested.name).toBe('turystack.notification.requested')
		expect(NotificationRequested.schema).toBe(notificationRequestSchema)
	})

	it('accepts a request of people, of an organization and of a workspace', () => {
		expect(NotificationRequested.schema.parse(request)).toEqual(request)
		expect(
			NotificationRequested.schema.parse({
				...request,
				recipients: {
					kind: 'organization',
					organization_id: 'org_1',
				},
			}).recipients,
		).toEqual({
			kind: 'organization',
			organization_id: 'org_1',
		})
		expect(
			NotificationRequested.schema.safeParse({
				...request,
				recipients: {
					kind: 'workspace',
					workspace_id: 'wsp_1',
				},
			}).success,
		).toBe(true)
	})

	it.each([
		[
			'an empty identifier',
			{
				identifier: '',
			},
		],
		[
			'a number that is no number',
			{
				recipients: {
					...request.recipients,
					contacts: [
						{
							email: null,
							locale: 'en',
							phone: '+5511',
						},
					],
				},
			},
		],
		[
			'an unknown recipients kind',
			{
				recipients: {
					kind: 'everyone',
				},
			},
		],
		[
			'a missing workspace',
			{
				workspace_id: undefined,
			},
		],
	])('refuses %s', (_label, overrides) => {
		expect(
			NotificationRequested.schema.safeParse({
				...request,
				...overrides,
			}).success,
		).toBe(false)
	})
})
