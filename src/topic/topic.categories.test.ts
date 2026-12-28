import { describe, expect, it } from 'vitest'

import { fixtureTopicList } from '@/notifications.fixture.js'

import {
	assertTopicCategories,
	assertTopicPermissions,
} from '@/topic/topic.categories.js'

/** A topic summary, as `assertTopicCategories` reads it. */
function topic(id: string, audience: string | null, category: string) {
	return {
		audience,
		category,
		id,
	}
}

describe('assertTopicCategories', () => {
	it('passes when each topic uses a category of its app, and a topic of every app one all allow', () => {
		expect(() =>
			assertTopicCategories(fixtureTopicList, {
				console: [
					'billing',
					'chat',
					'iam',
				],
				member: [
					'chat',
					'custody',
					'iam',
				],
			}),
		).not.toThrow()
	})

	it('names every topic whose category its app does not allow, at once', () => {
		expect(() =>
			assertTopicCategories(
				[
					topic('custody.stay_received', 'member', 'custody'),
					topic('billing.invoice_paid', 'member', 'billing'),
					topic('iam.code_requested', null, 'iam'),
				],
				{
					console: [
						'billing',
					],
					member: [
						'custody',
						'iam',
					],
				},
			),
		).toThrow(
			"[assertTopicCategories] 2 topic(s) use a category outside their app's: 'billing.invoice_paid' uses category 'billing', not allowed in 'member' (custody, iam); 'iam.code_requested' (every app) uses category 'iam', not allowed in 'console'",
		)
	})

	it('fails a topic of an audience the map does not list', () => {
		expect(() =>
			assertTopicCategories(
				[
					topic('partner.payout_sent', 'partner', 'billing'),
				],
				{
					member: [
						'billing',
					],
				},
			),
		).toThrow(
			/'partner.payout_sent' is for audience 'partner', which the map does not list/,
		)
	})

	it('passes with no topics', () => {
		expect(() => assertTopicCategories([], {})).not.toThrow()
	})
})

describe('assertTopicPermissions', () => {
	const catalogue = [
		'console:payout.read',
	]

	it('passes when each team topic asks for a key of the catalogue, and leaves the other forms alone', () => {
		expect(() =>
			assertTopicPermissions(
				[
					{
						id: 'billing.payout_failed',
						permission: 'console:payout.read',
						recipients: 'team',
					},
					{
						id: 'custody.stay_received',
						permission: null,
						recipients: 'listed',
					},
				],
				catalogue,
			),
		).not.toThrow()
	})

	it('names every team topic without a permission, or with one out of the catalogue, at once', () => {
		expect(() =>
			assertTopicPermissions(
				[
					{
						id: 'billing.payout_failed',
						permission: 'console:payuot.read',
						recipients: 'team',
					},
					{
						id: 'custody.sea_session_overdue',
						permission: null,
						recipients: 'team',
					},
				],
				catalogue,
			),
		).toThrow(
			"[assertTopicPermissions] 2 team topic(s) without a permission of the catalogue: 'billing.payout_failed' asks for 'console:payuot.read', not in the catalogue; 'custody.sea_session_overdue' declares no permission",
		)
	})
})
