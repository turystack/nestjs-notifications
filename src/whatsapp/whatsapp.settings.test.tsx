import { Global, Injectable, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ConfigService } from '@turystack/nestjs-config'
import type { I18nTranslator } from '@turystack/nestjs-i18n'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import {
	describeNotificationsArchitecture,
	resetNotificationsArchitecture,
} from '@/architecture.js'
import { NotificationsModule } from '@/notifications.module.js'
import type { NotificationI18n } from '@/notifications.types.js'
import { FixtureRecipients, fixtureTopics } from '@/templates.fixture.js'
import { createNotificationsTestingModule } from '@/testing.js'

import { ChannelService } from '@/channel/channel.service.js'
import { MetaWhatsAppTransport } from '@/whatsapp/transports/meta.transport.js'
import {
	defineWhatsApp,
	defineWhatsAppAuthentication,
} from '@/whatsapp/whatsapp.define.js'
import {
	parseWhatsAppLanguages,
	pickWhatsAppLanguage,
	resolveWhatsAppTemplates,
} from '@/whatsapp/whatsapp.settings.js'

/** The approved languages of the owner's OTP template, the fallback first. */
const LANGUAGES = [
	'pt_BR',
	'en_US',
	'es',
	'fr',
	'de',
]

/** The OTP template as a product declares it: name and languages per environment. */
const otpWhatsApp = defineWhatsAppAuthentication({
	code: (properties) => properties.code,
	env: {
		languages: 'WHATSAPP_OTP_TEMPLATE_LANGUAGES',
		name: 'WHATSAPP_OTP_TEMPLATE_NAME',
	},
	id: 'iam.code',
	properties: z.object({
		code: z.string(),
	}),
})

/** A `fetch` answering what Meta would — never the network. */
function fakeMeta() {
	return vi.fn(
		async (_url: string | URL | Request, _init?: RequestInit) =>
			new Response(
				JSON.stringify({
					messages: [
						{
							id: 'wamid.1',
						},
					],
				}),
				{
					headers: {
						'Content-Type': 'application/json',
					},
					status: 200,
				},
			),
	)
}

/** The `template` of each body the fake Meta received. */
function sentTemplates(fetch: ReturnType<typeof fakeMeta>) {
	return fetch.mock.calls.map(
		([, init]) =>
			(
				JSON.parse(String(init?.body)) as {
					template: {
						language: {
							code: string
						}
						name: string
					}
				}
			).template,
	)
}

/** An app whose UI speaks three locales and folds every other into pt-br. */
@Injectable()
class ThreeLocalesI18n implements NotificationI18n {
	resolve(locale?: string | null): string {
		const base = (locale ?? '').toLowerCase()

		if (base.startsWith('en')) {
			return 'en'
		}

		if (base.startsWith('es')) {
			return 'es'
		}

		return 'pt-br'
	}

	async get(): Promise<I18nTranslator> {
		throw new Error('WhatsApp never translates')
	}
}

@Global()
@Module({
	exports: [
		ThreeLocalesI18n,
	],
	providers: [
		ThreeLocalesI18n,
	],
})
class ThreeLocalesI18nModule {}

/** Stands for `ConfigModule`: the variables of one environment. */
function configModule(values: Record<string, string | undefined>) {
	@Global()
	@Module({
		exports: [
			ConfigService,
		],
		providers: [
			{
				provide: ConfigService,
				useValue: {
					get: (key: string) => values[key],
				},
			},
		],
	})
	class FakeConfigModule {}

	return FakeConfigModule
}

async function bootMeta(
	values: Record<string, string | undefined>,
	fetch = fakeMeta(),
) {
	const app = await Test.createTestingModule({
		imports: [
			configModule(values),
			ThreeLocalesI18nModule,
			NotificationsModule.forRoot((config) => ({
				i18n: ThreeLocalesI18n,
				recipients: FixtureRecipients,
				topics: fixtureTopics([
					otpWhatsApp,
				]),
				whatsapp: {
					accessToken: 'token-1',
					delivery: config.get('WHATSAPP_DELIVERY' as never) as 'meta',
					fetch,
					phoneNumberId: '106540352242922',
				},
			})),
		],
	}).compile()

	await app.init()

	return app
}

describe('pickWhatsAppLanguage', () => {
	it.each([
		[
			'pt-br',
			'pt_BR',
		],
		[
			'pt-BR',
			'pt_BR',
		],
		[
			'pt_BR',
			'pt_BR',
		],
		[
			'en',
			'en_US',
		],
		[
			'en-US',
			'en_US',
		],
		[
			'en-gb',
			'en_US',
		],
		[
			'es',
			'es',
		],
		[
			'es-AR',
			'es',
		],
		[
			'fr',
			'fr',
		],
		[
			'fr-CA',
			'fr',
		],
		[
			'de',
			'de',
		],
		[
			'pt-PT',
			'pt_BR',
		],
		[
			'it',
			'pt_BR',
		],
		[
			'',
			'pt_BR',
		],
	])('%s → %s', (locale, code) => {
		expect(pickWhatsAppLanguage(locale, LANGUAGES)).toBe(code)
	})

	it('prefers the exact region, then the bare language, then the first of the language', () => {
		const codes = [
			'en_GB',
			'es_MX',
			'es',
			'en_US',
		]

		expect(pickWhatsAppLanguage('en-us', codes)).toBe('en_US')
		expect(pickWhatsAppLanguage('en', codes)).toBe('en_GB')
		expect(pickWhatsAppLanguage('es-co', codes)).toBe('es')
		expect(pickWhatsAppLanguage('es-mx', codes)).toBe('es_MX')
	})
})

describe('pickWhatsAppLanguage · edges', () => {
	it('skips a script subtag to find the region', () => {
		expect(
			pickWhatsAppLanguage('zh-Hant-TW', [
				'en',
				'zh_CN',
				'zh_TW',
			]),
		).toBe('zh_TW')
	})

	it('refuses an empty list', () => {
		expect(() => pickWhatsAppLanguage('pt-br', [])).toThrow(RangeError)
	})
})

describe('parseWhatsAppLanguages', () => {
	it('reads a comma-separated value or a list, trimmed, empties dropped', () => {
		expect(parseWhatsAppLanguages(' pt_BR, en_US ,es,,fr,de ')).toEqual(
			LANGUAGES,
		)
		expect(parseWhatsAppLanguages(LANGUAGES)).toEqual(LANGUAGES)
		expect(parseWhatsAppLanguages('')).toBeUndefined()
		expect(parseWhatsAppLanguages(' , ')).toBeUndefined()
		expect(parseWhatsAppLanguages(null)).toBeUndefined()
		expect(parseWhatsAppLanguages(undefined)).toBeUndefined()
	})
})

describe('defineWhatsApp · name and languages', () => {
	const components = () => []

	it('accepts an env key left undefined by a spread', () => {
		expect(() =>
			defineWhatsApp({
				components,
				env: {
					languages: undefined,
					name: 'WHATSAPP_ORDER_TEMPLATE_NAME',
				},
				id: 'iam.spread',
			}),
		).not.toThrow()
	})

	it('takes no name when the environment sets it', () => {
		expect(otpWhatsApp.name).toBeUndefined()
		expect(otpWhatsApp.env).toEqual({
			languages: 'WHATSAPP_OTP_TEMPLATE_LANGUAGES',
			name: 'WHATSAPP_OTP_TEMPLATE_NAME',
		})
	})

	it.each([
		[
			'a code out of Meta format',
			{
				languages: [
					'pt-br',
				],
			},
			/'pt-br' is not one of Meta's language codes/,
		],
		[
			'a repeated code',
			{
				languages: [
					'es',
					'es',
				],
			},
			/'es' is listed twice/,
		],
		[
			'an empty list',
			{
				languages: [],
			},
			/languages: a list of Meta's language codes/,
		],
		[
			'languages with language',
			{
				language: () => 'pt_BR',
				languages: [
					'pt_BR',
				],
			},
			/languages or language, not both/,
		],
		[
			'an env name out of upper snake case',
			{
				env: {
					name: 'otp-name',
				},
			},
			/env: \{ name\?, languages\? \}/,
		],
		[
			'an env key it does not know',
			{
				env: {
					template: 'WHATSAPP_OTP',
				},
			},
			/env: \{ name\?, languages\? \}/,
		],
	])('throws at import on %s', (_, extra, message) => {
		expect(() =>
			defineWhatsApp({
				components,
				id: 'iam.bad',
				name: 'bad',
				...(extra as object),
			}),
		).toThrow(message)
	})
})

describe('resolveWhatsAppTemplates', () => {
	const read = (values: Record<string, string>) => (variable: string) =>
		values[variable]

	it('reads the name and languages from the variables env names', () => {
		const resolved = resolveWhatsAppTemplates({
			delivery: 'meta',
			read: read({
				WHATSAPP_OTP_TEMPLATE_LANGUAGES: 'pt_BR,en_US,es,fr,de',
				WHATSAPP_OTP_TEMPLATE_NAME: 'bookingshop_otp',
			}),
			templates: [
				otpWhatsApp,
			],
		})

		expect(resolved.get('iam.code')).toEqual({
			languages: LANGUAGES,
			name: 'bookingshop_otp',
		})
	})

	it('lets whatsapp.templates win over the variables, and the variables over the definition', () => {
		const written = defineWhatsAppAuthentication({
			code: (properties: { code: string }) => properties.code,
			env: {
				name: 'WHATSAPP_OTP_TEMPLATE_NAME',
			},
			id: 'iam.written',
			languages: [
				'en_US',
			],
			name: 'written_in_code',
		})
		const variables = read({
			WHATSAPP_OTP_TEMPLATE_NAME: 'from_env',
		})

		expect(
			resolveWhatsAppTemplates({
				delivery: 'meta',
				read: variables,
				templates: [
					written,
				],
			}).get('iam.written'),
		).toEqual({
			languages: [
				'en_US',
			],
			name: 'from_env',
		})
		expect(
			resolveWhatsAppTemplates({
				delivery: 'meta',
				read: variables,
				settings: {
					'iam.written': {
						languages: [
							'de',
							'fr',
						],
						name: 'from_settings',
					},
				},
				templates: [
					written,
				],
			}).get('iam.written'),
		).toEqual({
			languages: [
				'de',
				'fr',
			],
			name: 'from_settings',
		})
		expect(
			resolveWhatsAppTemplates({
				delivery: 'meta',
				templates: [
					written,
				],
			}).get('iam.written'),
		).toEqual({
			languages: [
				'en_US',
			],
			name: 'written_in_code',
		})
	})

	it('fails meta without a name, naming the variable', () => {
		expect(() =>
			resolveWhatsAppTemplates({
				delivery: 'meta',
				read: read({
					WHATSAPP_OTP_TEMPLATE_LANGUAGES: 'pt_BR',
				}),
				templates: [
					otpWhatsApp,
				],
			}),
		).toThrow(
			/'iam\.code' has no name in WhatsApp Manager — set WHATSAPP_OTP_TEMPLATE_NAME/,
		)
	})

	it('fails meta without languages when env names their variable', () => {
		expect(() =>
			resolveWhatsAppTemplates({
				delivery: 'meta',
				read: read({
					WHATSAPP_OTP_TEMPLATE_LANGUAGES: ' ',
					WHATSAPP_OTP_TEMPLATE_NAME: 'bookingshop_otp',
				}),
				templates: [
					otpWhatsApp,
				],
			}),
		).toThrow(
			/'iam\.code' has no languages — set WHATSAPP_OTP_TEMPLATE_LANGUAGES/,
		)
	})

	it('fails meta without a name nor env, naming the setting', () => {
		const bare = defineWhatsApp({
			components: () => [],
			id: 'iam.bare',
		})

		expect(() =>
			resolveWhatsAppTemplates({
				delivery: 'meta',
				templates: [
					bare,
				],
			}),
		).toThrow(/set whatsapp\.templates\['iam\.bare'\]\.name/)
	})

	it('names the variable of a bad value', () => {
		expect(() =>
			resolveWhatsAppTemplates({
				delivery: 'local',
				read: read({
					WHATSAPP_OTP_TEMPLATE_LANGUAGES: 'pt-BR,en',
				}),
				templates: [
					otpWhatsApp,
				],
			}),
		).toThrow(
			/WHATSAPP_OTP_TEMPLATE_LANGUAGES — 'pt-BR' is not one of Meta's language codes/,
		)
		expect(() =>
			resolveWhatsAppTemplates({
				delivery: 'local',
				read: read({
					WHATSAPP_OTP_TEMPLATE_NAME: 'Booking OTP',
				}),
				templates: [
					otpWhatsApp,
				],
			}),
		).toThrow(
			/WHATSAPP_OTP_TEMPLATE_NAME 'Booking OTP' is not a WhatsApp Manager name/,
		)
	})

	it('takes languages a config schema already split into a list', () => {
		expect(
			resolveWhatsAppTemplates({
				delivery: 'meta',
				read: (variable) =>
					variable === 'WHATSAPP_OTP_TEMPLATE_LANGUAGES'
						? LANGUAGES
						: 'bookingshop_otp',
				templates: [
					otpWhatsApp,
				],
			}).get('iam.code'),
		).toEqual({
			languages: LANGUAGES,
			name: 'bookingshop_otp',
		})
	})

	it("says the variable must be declared in the app's config schema", () => {
		expect(() =>
			resolveWhatsAppTemplates({
				delivery: 'meta',
				read: () => null,
				templates: [
					otpWhatsApp,
				],
			}),
		).toThrow(/declared in the app's config schema/)
	})

	it('fails on a setting for an id no WhatsApp template has', () => {
		expect(() =>
			resolveWhatsAppTemplates({
				delivery: 'local',
				settings: {
					'iam.cod': {
						name: 'bookingshop_otp',
					},
				},
				templates: [
					otpWhatsApp,
				],
			}),
		).toThrow(
			/whatsapp\.templates\['iam\.cod'\]: no WhatsApp template has that id/,
		)
	})

	it('keeps local working with nothing set: the id stands in for the name', () => {
		expect(
			resolveWhatsAppTemplates({
				delivery: 'local',
				templates: [
					otpWhatsApp,
				],
			}).get('iam.code'),
		).toEqual({
			name: 'iam.code',
		})
	})
})

describe('the Cloud API payload of each locale (fetch mocked, Meta never called)', () => {
	const people = [
		[
			'pt-BR',
			'pt_BR',
		],
		[
			'en',
			'en_US',
		],
		[
			'es',
			'es',
		],
		[
			'fr',
			'fr',
		],
		[
			'de',
			'de',
		],
		[
			'it',
			'pt_BR',
		],
	] as const

	it('boots meta from the variables and sends bookingshop_otp in the language of each person — fr and de not folded by the 3 UI locales', async () => {
		const fetch = fakeMeta()
		const app = await bootMeta(
			{
				WHATSAPP_DELIVERY: 'meta',
				WHATSAPP_OTP_TEMPLATE_LANGUAGES: 'pt_BR,en_US,es,fr,de',
				WHATSAPP_OTP_TEMPLATE_NAME: 'bookingshop_otp',
			},
			fetch,
		)
		const messaging = app.get(ChannelService)

		for (const [locale] of people) {
			await messaging.send(
				otpWhatsApp,
				{
					code: '482913',
				},
				{
					identifier: `otp-${locale}`,
					locale,
					to: '+55 11 98765-4321',
				},
			)
		}

		expect(sentTemplates(fetch)).toEqual(
			people.map(([, code]) => ({
				components: [
					{
						parameters: [
							{
								text: '482913',
								type: 'text',
							},
						],
						type: 'body',
					},
					{
						index: '0',
						parameters: [
							{
								text: '482913',
								type: 'text',
							},
						],
						sub_type: 'url',
						type: 'button',
					},
				],
				language: {
					code,
				},
				name: 'bookingshop_otp',
			})),
		)
		await app.close()
	})

	it.each([
		[
			'the name',
			{
				WHATSAPP_OTP_TEMPLATE_LANGUAGES: 'pt_BR,en_US,es,fr,de',
			},
			/set WHATSAPP_OTP_TEMPLATE_NAME/,
		],
		[
			'the languages',
			{
				WHATSAPP_OTP_TEMPLATE_NAME: 'bookingshop_otp',
			},
			/set WHATSAPP_OTP_TEMPLATE_LANGUAGES/,
		],
	])('fails the meta boot without %s', async (_, values, message) => {
		const fetch = fakeMeta()

		await expect(
			bootMeta(
				{
					WHATSAPP_DELIVERY: 'meta',
					...values,
				},
				fetch,
			),
		).rejects.toThrow(message)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('boots local with nothing set and keeps the message under the id', async () => {
		const app = await bootMeta({})
		const rendered = await app.get(ChannelService).render(
			otpWhatsApp,
			{
				code: '482913',
			},
			'fr',
		)

		// No languages: the old path — the app's locale, converted.
		expect(rendered).toMatchObject({
			language: 'pt_BR',
			locale: 'pt-br',
			name: 'iam.code',
		})
		await app.close()
	})

	it('takes whatsapp.templates in the testing module, as forRoot does', async () => {
		const fetch = fakeMeta()
		const messaging = createNotificationsTestingModule({
			locales: [
				'pt-br',
				'en',
				'es',
			],
			templates: [
				otpWhatsApp,
			],
			whatsAppTemplates: {
				'iam.code': {
					languages: 'pt_BR,en_US,es,fr,de',
					name: 'bookingshop_otp',
				},
			},
			whatsAppTransport: new MetaWhatsAppTransport({
				accessToken: 'token-1',
				fetch,
				phoneNumberId: '1',
			}),
		})

		await messaging.channels.send(
			otpWhatsApp,
			{
				code: '482913',
			},
			{
				identifier: 'otp-de',
				locale: 'de-DE',
				to: '+55 11 98765-4321',
			},
		)

		expect(sentTemplates(fetch)).toMatchObject([
			{
				language: {
					code: 'de',
				},
				name: 'bookingshop_otp',
			},
		])
	})
})

describe('architecture', () => {
	it('lists the variables of a template set per environment — never a value', () => {
		resetNotificationsArchitecture()
		defineWhatsAppAuthentication({
			code: (properties: { code: string }) => properties.code,
			env: {
				languages: 'WHATSAPP_OTP_TEMPLATE_LANGUAGES',
				name: 'WHATSAPP_OTP_TEMPLATE_NAME',
			},
			id: 'iam.code',
		})
		defineWhatsApp({
			components: () => [],
			id: 'orders.shipped',
			languages: [
				'pt_BR',
				'en_US',
			],
			name: 'order_shipped',
		})

		expect(describeNotificationsArchitecture()).toEqual([
			{
				items: [
					{
						category: 'authentication',
						env: {
							languages: 'WHATSAPP_OTP_TEMPLATE_LANGUAGES',
							name: 'WHATSAPP_OTP_TEMPLATE_NAME',
						},
						id: 'iam.code',
						languages: [],
						name: '',
						topics: [],
					},
					{
						category: null,
						id: 'orders.shipped',
						languages: [
							'pt_BR',
							'en_US',
						],
						name: 'order_shipped',
						topics: [],
					},
				],
				section: 'whatsapp',
				source: '@turystack/nestjs-notifications',
				version: 1,
			},
		])
		resetNotificationsArchitecture()
	})
})
