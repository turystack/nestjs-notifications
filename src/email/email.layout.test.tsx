import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { createNotificationsTestingModule, keyTranslator } from '@/testing.js'

import { defineEmail } from '@/email/email.define.js'
import {
	assertEmailLayout,
	EMAIL_LAYOUT_KEYS,
	EmailButton,
	EmailCode,
	EmailHeading,
	type EmailLayoutOptions,
	EmailStrong,
	EmailText,
	isTestStage,
	stageLabel,
} from '@/email/email.layout.js'

const brand = {
	colors: {
		background: '#f4f4f5',
		border: '#e4e4e7',
		card: '#ffffff',
		muted: '#71717a',
		primary: '#14161b',
		primaryForeground: '#ffffff',
		text: '#14161b',
		warningBackground: '#fef9c3',
		warningBorder: '#eab308',
		warningText: '#713f12',
	},
	logo: {
		height: 32,
		url: 'https://auth.acme.test/logo.png',
		width: 112,
	},
	name: 'Acme',
} as const satisfies EmailLayoutOptions['brand']

const welcomeEmail = defineEmail<{
	link: string
	name: string
}>({
	id: 'test.welcome',
	preview: (t) => t('test.welcome.preview' as never),
	render: (t, properties) => (
		<>
			<EmailHeading>{t('test.welcome.title' as never)}</EmailHeading>
			<EmailText>
				{t('test.welcome.body' as never)}{' '}
				<EmailStrong>{properties.name}</EmailStrong>
			</EmailText>
			<EmailCode>123456</EmailCode>
			<EmailButton href={properties.link}>
				{t('test.welcome.action' as never)}
			</EmailButton>
			<EmailText tone="muted">{t('test.welcome.note' as never)}</EmailText>
		</>
	),
	subject: (t) => t('test.welcome.subject' as never),
})

async function renderFor(
	stage: string,
	wearing: EmailLayoutOptions['brand'] = brand,
) {
	const email = createNotificationsTestingModule({
		layout: {
			brand: wearing,
			stage,
		},
		templates: [
			welcomeEmail,
		],
	})

	await email.channels.send(
		welcomeEmail,
		{
			link: 'https://auth.acme.test/invitation?token=t',
			name: 'Ana',
		},
		{
			identifier: 'fact-1',
			locale: 'pt-br',
			to: 'ana@acme.test',
		},
	)

	const sent = email.emails[0]

	if (!sent) {
		throw new Error('nothing was sent')
	}

	return sent
}

describe('EmailLayout', () => {
	it('marks every message off prd with a banner naming the stage in upper case and the brand', async () => {
		for (const [stage, label] of [
			[
				'dev',
				'DEV',
			],
			[
				'stg',
				'STG',
			],
			[
				'joao',
				'JOAO',
			],
		]) {
			const sent = await renderFor(stage)

			expect(sent.html).toContain(
				`${EMAIL_LAYOUT_KEYS.environment} {&quot;brand&quot;:&quot;Acme&quot;,&quot;stage&quot;:&quot;${label}&quot;}`,
			)
			expect(sent.text).toContain(
				`${EMAIL_LAYOUT_KEYS.environment} {"brand":"Acme","stage":"${label}"}`,
			)
		}
	})

	it('sends no banner on prd', async () => {
		const sent = await renderFor('prd')

		expect(sent.html).not.toContain(EMAIL_LAYOUT_KEYS.environment)
		expect(sent.text).not.toContain(EMAIL_LAYOUT_KEYS.environment)
	})

	it('paints with the injected brand: its logo, name and colours, inlined', async () => {
		const sent = await renderFor('dev')

		expect(sent.html).toContain('src="https://auth.acme.test/logo.png"')
		expect(sent.html).toContain('alt="Acme"')
		expect(sent.html).toContain('lang="pt-br"')

		// Tailwind inlines each colour as `rgb(r,g,b)`.
		for (const colour of Object.values(brand.colors)) {
			const [red, green, blue] = [
				1,
				3,
				5,
			].map((start) => Number.parseInt(colour.slice(start, start + 2), 16))

			expect(sent.html).toContain(`rgb(${red},${green},${blue})`)
		}

		expect(sent.html).not.toContain('rem;')
		expect(sent.html).not.toContain('#eaeaea')

		// Tailwind is resolved into inline styles: no utility class survives
		// as the only carrier of a colour.
		expect(sent.html).not.toMatch(/class="[^"]*bg-brand-/)
	})

	it('writes the name where a brand with no logo has none to show', async () => {
		const { html } = await renderFor('prd', {
			colors: brand.colors,
			name: brand.name,
		})

		expect(html).toMatch(/<p[^>]*>Acme<\/p>/)
		expect(html).not.toContain('<img')
	})

	it('wraps the body with the signature, the automatic-message line and the preview', async () => {
		const sent = await renderFor('prd')

		expect(sent.html).toContain(
			`${EMAIL_LAYOUT_KEYS.signature} {&quot;brand&quot;:&quot;Acme&quot;}`,
		)
		expect(sent.html).toContain(EMAIL_LAYOUT_KEYS.automatic)
		expect(sent.html).toContain('test.welcome.preview')
		expect(sent.html).toContain(
			'href="https://auth.acme.test/invitation?token=t"',
		)
		expect(sent.html).toMatch(/<h1[^>]*>test\.welcome\.title<\/h1>/)
		expect(sent.html).toMatch(/<strong[^>]*>Ana<\/strong>/)
		expect(sent.text).toContain('123456')
		expect(sent.text).toContain('test.welcome.body Ana')
	})

	it('renders a template bare without a layout', async () => {
		const email = createNotificationsTestingModule({
			templates: [
				welcomeEmail,
			],
		})

		await email.channels.send(
			welcomeEmail,
			{
				link: 'https://auth.acme.test/x',
				name: 'Ana',
			},
			{
				identifier: 'fact-1',
				locale: 'en',
				to: 'ana@acme.test',
			},
		)

		expect(email.emails[0]?.html).not.toContain(EMAIL_LAYOUT_KEYS.signature)
	})
})

describe('assertEmailLayout', () => {
	it('accepts hex colours and an absolute logo URL', () => {
		expect(() =>
			assertEmailLayout({
				brand,
				stage: 'dev',
			}),
		).not.toThrow()
	})

	it('accepts a brand with no logo', () => {
		expect(() =>
			assertEmailLayout({
				brand: {
					colors: brand.colors,
					name: brand.name,
				},
				stage: 'dev',
			}),
		).not.toThrow()
	})

	it('refuses a colour an e-mail client cannot read', () => {
		expect(() =>
			assertEmailLayout({
				brand: {
					...brand,
					colors: {
						...brand.colors,
						primary: 'oklch(0.2 0 0)',
					},
				},
				stage: 'dev',
			}),
		).toThrow(/layout\.brand\.colors\.primary must be a hex colour/)
	})

	it('refuses a logo path an inbox cannot resolve', () => {
		expect(() =>
			assertEmailLayout({
				brand: {
					...brand,
					logo: {
						height: 40,
						url: '/logo.png',
						width: 118,
					},
				},
				stage: 'dev',
			}),
		).toThrow(/absolute http\(s\) URL/)
	})

	it('refuses a blank brand name', () => {
		expect(() =>
			assertEmailLayout({
				brand: {
					...brand,
					name: ' ',
				},
				stage: 'dev',
			}),
		).toThrow(/brand\.name must not be blank/)
	})

	it('fails the testing module the way it fails the boot', () => {
		expect(() =>
			createNotificationsTestingModule({
				layout: {
					brand: {
						...brand,
						logo: {
							height: 40,
							url: 'logo.png',
							width: 118,
						},
					},
					stage: 'dev',
				},
				templates: [],
			}),
		).toThrow(/absolute/)
	})
})

describe('the stage', () => {
	it('is a test stage everywhere but prd, in any case', () => {
		expect(isTestStage('dev')).toBe(true)
		expect(isTestStage('stg')).toBe(true)
		expect(isTestStage('joao')).toBe(true)
		expect(isTestStage('prd')).toBe(false)
		expect(isTestStage(' PRD ')).toBe(false)
	})

	it('reads in upper case on the banner', () => {
		expect(stageLabel('joao')).toBe('JOAO')
		expect(stageLabel(' dev ')).toBe('DEV')
	})
})

describe('the layout keys', () => {
	it('are translated by the template’s own t', () => {
		const t = keyTranslator()

		expect(t(EMAIL_LAYOUT_KEYS.automatic as never)).toBe(
			'email.layout.automatic',
		)
	})
})

describe('the lib holds no colour', () => {
	it('has no hex literal outside tests: every colour is the app’s brand', () => {
		const directory = dirname(fileURLToPath(import.meta.url))
		const sources = readdirSync(directory, {
			recursive: true,
		})
			.map(String)
			.filter((file) => /\.tsx?$/.test(file))
			.filter((file) => !/\.test\.tsx?$|\.fixture\.tsx?$/.test(file))
		const offenders = sources.filter((file) =>
			/['"`]#(?:[0-9a-f]{3}|[0-9a-f]{6})\b/i.test(
				readFileSync(join(directory, file), 'utf8'),
			),
		)

		expect(sources.length).toBeGreaterThan(10)
		expect(offenders).toEqual([])
	})
})
