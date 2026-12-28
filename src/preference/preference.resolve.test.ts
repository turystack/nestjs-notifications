import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
	chatMessageReceived,
	fixtureTopicList,
	invoiceOverdue,
	stayReceived,
	stayReceivedEmail,
} from '@/notifications.fixture.js'

import {
	declaresChannel,
	effectivePreferences,
	enabledChannels,
	notificationPreferenceAlways,
	notificationPreferenceCatalog,
	overridePreferences,
} from '@/preference/preference.resolve.js'
import { defineTopic } from '@/topic/topic.define.js'

describe('notificationPreferenceCatalog', () => {
	it('offers one switch per category and channel of the optional topics, all on', () => {
		expect(notificationPreferenceCatalog(fixtureTopicList)).toEqual([
			{
				category: 'chat',
				channel: 'push',
				enabled: true,
			},
			{
				category: 'custody',
				channel: 'in_app',
				enabled: true,
			},
			{
				category: 'custody',
				channel: 'email',
				enabled: true,
			},
			{
				category: 'custody',
				channel: 'push',
				enabled: true,
			},
		])
	})

	it('leaves the mandatory topics out — a category shared with an optional one keeps only its switches', () => {
		const optional = defineTopic({
			category: 'billing',
			channels: {
				inApp: true,
			},
			id: 'billing.receipt_ready',
			payload: z.object({}),
			recipients: 'listed',
		})

		expect(
			notificationPreferenceCatalog([
				invoiceOverdue,
			]),
		).toEqual([])
		expect(
			notificationPreferenceCatalog([
				invoiceOverdue,
				optional,
			]),
		).toEqual([
			{
				category: 'billing',
				channel: 'in_app',
				enabled: true,
			},
		])
	})
})

describe('notificationPreferenceAlways', () => {
	it('lists each mandatory topic with its preference channels, by category then id', () => {
		expect(notificationPreferenceAlways(fixtureTopicList)).toEqual([
			{
				category: 'billing',
				channels: [
					'in_app',
					'whatsapp',
				],
				topic: 'billing.invoice_overdue',
			},
			{
				category: 'iam',
				channels: [
					'email',
					'whatsapp',
				],
				topic: 'iam.code_requested',
			},
		])
	})

	it('orders two mandatory topics of a category by id, and skips one on no preference channel', () => {
		const realtimeOnly = defineTopic({
			category: 'billing',
			channels: {
				realtime: true,
			},
			id: 'billing.live_total',
			mandatory: true,
			payload: z.object({}),
		})
		const another = defineTopic({
			category: 'billing',
			channels: {
				email: {
					template: stayReceivedEmail,
				},
			},
			id: 'billing.card_expired',
			mandatory: true,
			payload: z.object({}),
			recipients: 'team',
		})

		expect(
			notificationPreferenceAlways([
				invoiceOverdue,
				realtimeOnly,
				another,
				stayReceived,
			]).map(({ topic }) => topic),
		).toEqual([
			'billing.card_expired',
			'billing.invoice_overdue',
		])
	})
})

describe('effectivePreferences', () => {
	it('applies the stored choices to the switches; a mandatory topic has none', () => {
		const entries = effectivePreferences(
			[
				stayReceived,
				invoiceOverdue,
			],
			[
				{
					audience: 'member',
					category: 'custody',
					channel: 'email',
					enabled: false,
				},
				{
					audience: 'console',
					category: 'billing',
					channel: 'whatsapp',
					enabled: false,
				},
			],
		)

		expect(
			entries.map(
				({ category, channel, enabled }) => `${category}.${channel}=${enabled}`,
			),
		).toEqual([
			'custody.in_app=true',
			'custody.email=false',
			'custody.push=true',
		])
	})
})

describe('enabledChannels', () => {
	it('is the declared channels minus those turned off', () => {
		expect([
			...enabledChannels(stayReceived, [
				{
					audience: 'member',
					channel: 'email',
					enabled: false,
				},
				{
					audience: 'member',
					channel: 'push',
					enabled: true,
				},
			]),
		]).toEqual([
			'in_app',
			'push',
		])
	})

	it('ignores the choices of a mandatory topic', () => {
		expect([
			...enabledChannels(invoiceOverdue, [
				{
					audience: 'console',
					channel: 'whatsapp',
					enabled: false,
				},
			]),
		]).toEqual([
			'in_app',
			'whatsapp',
		])
	})
})

describe('declaresChannel', () => {
	it('reads in_app from inApp and the others by name', () => {
		expect(declaresChannel(chatMessageReceived.channels, 'push')).toBe(true)
		expect(declaresChannel(chatMessageReceived.channels, 'in_app')).toBe(false)
		expect(declaresChannel(stayReceived.channels, 'in_app')).toBe(true)
	})

	it('lets an organization’s choice override the person’s own, whatever the order', () => {
		const own = {
			audience: 'console',
			category: 'billing',
			channel: 'email' as const,
			enabled: false,
			organization_id: null,
		}
		const organization = {
			...own,
			enabled: true,
			organization_id: 'org_1',
		}

		expect(
			overridePreferences([
				organization,
				own,
			]),
		).toEqual([
			organization,
		])
		expect(
			overridePreferences([
				own,
				organization,
			]),
		).toEqual([
			organization,
		])
		expect(
			overridePreferences([
				own,
			]),
		).toEqual([
			own,
		])
	})
})
