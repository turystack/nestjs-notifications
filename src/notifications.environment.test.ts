import { describe, expect, it } from 'vitest'

import {
	notificationsEnvironmentSchema,
	pushOptionsOf,
	realtimeOptionsOf,
} from '@/notifications.environment.js'

describe('notificationsEnvironmentSchema', () => {
	it('accepts an empty environment: every channel local', () => {
		expect(notificationsEnvironmentSchema.parse({})).toEqual({})
	})

	it('reads the bundle id of each app, and refuses an entry that is not one', () => {
		const read = (value: string) =>
			notificationsEnvironmentSchema.shape.APNS_BUNDLE_IDS.safeParse(value)

		expect(
			read('member=com.acme.member, management=com.acme.team').data,
		).toEqual({
			management: 'com.acme.team',
			member: 'com.acme.member',
		})

		for (const value of [
			'com.acme.member',
			'member=',
			'member=com.acme=member',
		]) {
			expect(read(value).success).toBe(false)
		}
	})

	it('parses a stage’s keys and refuses malformed ones', () => {
		expect(
			notificationsEnvironmentSchema.parse({
				APNS_ENVIRONMENT: 'sandbox',
				APNS_KEY_ID: 'ABC123DEFG',
				PUSH_DELIVERY: 'live',
				REALTIME_EVENTS_ENDPOINT:
					'https://x.appsync-api.us-east-1.amazonaws.com/event',
				REALTIME_EVENTS_NAMESPACES: ' user, chat ,',
				REALTIME_EVENTS_REGION: ' us-east-1 ',
			}),
		).toMatchObject({
			APNS_KEY_ID: 'ABC123DEFG',
			PUSH_DELIVERY: 'live',
			REALTIME_EVENTS_NAMESPACES: [
				'user',
				'chat',
			],
			REALTIME_EVENTS_REGION: 'us-east-1',
		})

		for (const invalid of [
			{
				PUSH_DELIVERY: 'apns',
			},
			{
				APNS_KEY_ID: 'short',
			},
			{
				APNS_ENVIRONMENT: 'staging',
			},
			{
				REALTIME_EVENTS_ENDPOINT: 'not a url',
			},
			{
				REALTIME_EVENTS_REGION: ' ',
			},
			{
				EMAIL_FROM: ' ',
			},
			{
				WHATSAPP_DELIVERY: 'twilio',
			},
			{
				REALTIME_EVENTS_NAMESPACES: 'user,chat_rooms',
			},
		]) {
			expect(notificationsEnvironmentSchema.safeParse(invalid).success).toBe(
				false,
			)
		}

		expect(Object.keys(notificationsEnvironmentSchema.shape).sort()).toEqual([
			'APNS_BUNDLE_IDS',
			'APNS_ENVIRONMENT',
			'APNS_KEY_ID',
			'APNS_PRIVATE_KEY',
			'APNS_TEAM_ID',
			'EMAIL_FROM',
			'FCM_SERVICE_ACCOUNT',
			'KAPSO_API_KEY',
			'PUSH_DELIVERY',
			'REALTIME_EVENTS_ENDPOINT',
			'REALTIME_EVENTS_NAMESPACES',
			'REALTIME_EVENTS_REGION',
			'WHATSAPP_ACCESS_TOKEN',
			'WHATSAPP_DELIVERY',
			'WHATSAPP_PHONE_NUMBER_ID',
		])
	})
})

describe('pushOptionsOf', () => {
	it('names APNs only with its four keys, FCM with its account, local by default', () => {
		expect(pushOptionsOf({})).toEqual({
			delivery: 'local',
		})
		expect(
			pushOptionsOf({
				APNS_KEY_ID: 'ABC123DEFG',
				PUSH_DELIVERY: 'live',
			}),
		).toEqual({
			delivery: 'live',
		})
		expect(
			pushOptionsOf({
				APNS_BUNDLE_IDS: {
					member: 'com.acme.member',
				},
				APNS_KEY_ID: 'ABC123DEFG',
				APNS_PRIVATE_KEY: 'pem',
				APNS_TEAM_ID: 'DEF123GHIJ',
				FCM_SERVICE_ACCOUNT: '{}',
				PUSH_DELIVERY: 'live',
			}),
		).toEqual({
			apns: {
				bundleIds: {
					member: 'com.acme.member',
				},
				environment: 'production',
				keyId: 'ABC123DEFG',
				privateKey: 'pem',
				teamId: 'DEF123GHIJ',
			},
			delivery: 'live',
			fcm: {
				serviceAccount: '{}',
			},
		})
	})
})

describe('realtimeOptionsOf', () => {
	it('passes the endpoint, the namespaces and the region when set', () => {
		expect(realtimeOptionsOf({})).toEqual({})
		expect(
			realtimeOptionsOf({
				REALTIME_EVENTS_ENDPOINT: 'https://e/event',
				REALTIME_EVENTS_NAMESPACES: [
					'user',
					'chat',
				],
			}),
		).toEqual({
			endpoint: 'https://e/event',
			namespaces: [
				'user',
				'chat',
			],
		})
		expect(
			realtimeOptionsOf({
				REALTIME_EVENTS_ENDPOINT: 'http://emulator:4580/event',
				REALTIME_EVENTS_REGION: 'us-east-1',
			}),
		).toEqual({
			endpoint: 'http://emulator:4580/event',
			region: 'us-east-1',
		})
	})
})
