import type { I18nTranslator } from '@turystack/nestjs-i18n'
import type { ReactElement, ReactNode } from 'react'
import {
	Body,
	Button,
	Container,
	Head,
	Heading,
	Hr,
	Html,
	Img,
	Preview,
	pixelBasedPreset,
	Section,
	Tailwind,
	Text,
} from 'react-email'

/**
 * The colours the layout paints with, each a hex value (`#rrggbb`): e-mail
 * clients read neither `oklch()` nor custom properties. The app's brand
 * package holds them; the lib holds none.
 */
export type EmailBrandColors = {
	/** The page around the card. */
	background: string
	/** The divider and the card's outline. */
	border: string
	/** The card the message sits on. */
	card: string
	/** The footer and secondary lines. */
	muted: string
	/** The call to action's fill. */
	primary: string
	/** The call to action's label. */
	primaryForeground: string
	/** Headings and body copy. */
	text: string
	/** The test-environment banner's fill. */
	warningBackground: string
	/** The banner's bottom rule. */
	warningBorder: string
	/** The banner's text. */
	warningText: string
}

/** What a message wears: the brand's name, its colours and, when it has one, its raster logo. */
export type EmailBrand = {
	colors: EmailBrandColors
	/**
	 * The wordmark as a PNG at an absolute public URL — Gmail and Outlook
	 * render no SVG and no `data:` image. `width` and `height` are the CSS
	 * pixels it is drawn at; ship the file at twice that for sharp screens.
	 * Without it the message opens with the brand's name, written.
	 */
	logo?: {
		height: number
		url: string
		width: number
	}
	/** The product's name: the logo's `alt`, the signature, the banner. */
	name: string
}

/**
 * `layout` of `EmailModule.forRoot`: every template's body is rendered inside
 * the layout — the card, the logo, the footer — and, on every stage but
 * `prd`, under a banner saying the message is a test.
 */
export type EmailLayoutOptions = {
	brand: EmailBrand
	/** `config.get('STAGE')`: `prd` drops the banner, any other stage shows it. */
	stage: string
}

/** The stage whose e-mail is real: the only one without the banner. */
export const PRODUCTION_STAGE = 'prd'

/**
 * The keys the layout translates, in the app's own messages (the strict `t`
 * fails the render on a missing one):
 *
 * - `email.layout.environment` — `{stage}` (upper case) and `{brand}`;
 * - `email.layout.signature` — `{brand}`;
 * - `email.layout.automatic` — no parameter.
 */
export const EMAIL_LAYOUT_KEYS = {
	automatic: 'email.layout.automatic',
	environment: 'email.layout.environment',
	signature: 'email.layout.signature',
} as const

function isAbsoluteUrl(url: string): boolean {
	try {
		return [
			'http:',
			'https:',
		].includes(new URL(url).protocol)
	} catch {
		return false
	}
}

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

/**
 * Checks a layout at boot: a non-hex colour or a relative logo URL would
 * render a message that looks broken in every inbox, far from the cause.
 *
 * @throws {Error} naming the first value that is wrong.
 */
export function assertEmailLayout(layout: EmailLayoutOptions): void {
	for (const [name, value] of Object.entries(layout.brand.colors)) {
		const isHex = typeof value === 'string' && HEX_COLOR.test(value)

		if (!isHex) {
			throw new Error(
				`[EmailModule] layout.brand.colors.${name} must be a hex colour (#rgb or #rrggbb) — e-mail clients read nothing else`,
			)
		}
	}

	if (layout.brand.logo && !isAbsoluteUrl(layout.brand.logo.url)) {
		throw new Error(
			'[EmailModule] layout.brand.logo.url must be an absolute http(s) URL — an inbox has no origin to resolve a path against',
		)
	}

	const brandName = layout.brand.name.trim()

	if (brandName === '') {
		throw new Error('[EmailModule] layout.brand.name must not be blank')
	}
}

/** The banner's stage as it reads: `dev` → `DEV`, `joao` → `JOAO`. */
export function stageLabel(stage: string): string {
	return stage.trim().toUpperCase()
}

/** Whether a message of this stage carries the test banner: every stage but `prd`. */
export function isTestStage(stage: string): boolean {
	return stage.trim().toLowerCase() !== PRODUCTION_STAGE
}

/**
 * The Tailwind theme of one brand: its colours as the `brand-*` palette
 * (`bg-brand-card`, `text-brand-muted`), on the pixel preset — `rem` is not
 * read by every client.
 */
function tailwindConfig(colors: EmailBrandColors) {
	return {
		presets: [
			pixelBasedPreset,
		],
		theme: {
			extend: {
				colors: {
					brand: {
						background: colors.background,
						border: colors.border,
						card: colors.card,
						muted: colors.muted,
						primary: colors.primary,
						'primary-foreground': colors.primaryForeground,
						text: colors.text,
						'warning-background': colors.warningBackground,
						'warning-border': colors.warningBorder,
						'warning-text': colors.warningText,
					},
				},
				fontFamily: {
					sans: [
						'-apple-system',
						'BlinkMacSystemFont',
						'"Segoe UI"',
						'Roboto',
						'Helvetica',
						'Arial',
						'sans-serif',
					],
				},
			},
		},
	}
}

/** The words the layout writes around a template's body, translated. */
export type EmailLayoutCopy = {
	automatic: string
	/** The banner's line; `undefined` on `prd`. */
	environment?: string
	signature: string
}

/**
 * The layout's words in the message's locale, from the app's messages. The
 * lib's own `t` is untyped by the app's registry, so the keys are passed
 * through a plain signature.
 */
export function translateLayout(
	t: I18nTranslator,
	layout: EmailLayoutOptions,
): EmailLayoutCopy {
	const translate = t as unknown as (
		key: string,
		values?: Record<string, string>,
	) => string
	const brand = layout.brand.name

	return {
		automatic: translate(EMAIL_LAYOUT_KEYS.automatic),
		...(isTestStage(layout.stage) && {
			environment: translate(EMAIL_LAYOUT_KEYS.environment, {
				brand,
				stage: stageLabel(layout.stage),
			}),
		}),
		signature: translate(EMAIL_LAYOUT_KEYS.signature, {
			brand,
		}),
	}
}

/** Props of {@link EmailLayout}. */
export type EmailLayoutProps = {
	brand: EmailBrand
	children: ReactNode
	copy: EmailLayoutCopy
	/** The resolved locale: the document's `lang`. */
	locale: string
	/** The line an inbox shows after the subject. */
	preview?: string
}

/**
 * The page every message is: a light page, the test banner across the top
 * off `prd`, and a centred white card with the logo, the template's body, a
 * divider and the signature with the "do not reply" line.
 * `EmailModule.forRoot({ layout })` wraps each template in it; render it by
 * hand only to preview a body.
 */
export function EmailLayout({
	brand,
	children,
	copy,
	locale,
	preview,
}: EmailLayoutProps): ReactElement {
	return (
		<Html lang={locale}>
			<Tailwind config={tailwindConfig(brand.colors)}>
				<Head />
				{preview ? <Preview>{preview}</Preview> : null}
				<Body
					className="m-0 bg-brand-background p-0 font-sans"
					lang={locale}
				>
					{copy.environment ? (
						<Section className="w-full border-0 border-brand-warning-border border-b-2 border-solid bg-brand-warning-background">
							<Text className="m-0 px-6 py-3 text-center font-bold text-brand-warning-text text-sm">
								{copy.environment}
							</Text>
						</Section>
					) : null}
					<Container className="mx-auto w-full max-w-[600px] px-4 py-10">
						<Section className="rounded-[24px] border border-brand-border border-solid bg-brand-card px-10 py-10">
							{brand.logo ? (
								<Img
									alt={brand.name}
									className="block"
									height={brand.logo.height}
									src={brand.logo.url}
									width={brand.logo.width}
								/>
							) : (
								<Text className="m-0 font-bold text-brand-text text-xl">
									{brand.name}
								</Text>
							)}
							<Section className="mt-8">{children}</Section>
							<Hr
								className="my-8"
								style={{
									borderTop: `1px solid ${brand.colors.border}`,
								}}
							/>
							<Text className="m-0 font-bold text-brand-muted text-sm">
								{copy.signature}
							</Text>
							<Text className="m-0 mt-1 text-brand-muted text-sm">
								{copy.automatic}
							</Text>
						</Section>
					</Container>
				</Body>
			</Tailwind>
		</Html>
	)
}

/** Props of the blocks that hold text. */
export type EmailBlockProps = {
	children: ReactNode
}

/** The message's title: one per message, first in the body. */
export function EmailHeading({ children }: EmailBlockProps): ReactElement {
	return (
		<Heading
			as="h1"
			className="m-0 mb-4 font-bold text-2xl text-brand-text"
		>
			{children}
		</Heading>
	)
}

/** Props of {@link EmailText}. */
export type EmailTextProps = EmailBlockProps & {
	/** `muted` for a secondary line — an expiry, a "not you?". */
	tone?: 'default' | 'muted'
}

/** A paragraph of the body. */
export function EmailText({
	children,
	tone = 'default',
}: EmailTextProps): ReactElement {
	return (
		<Text
			className={
				tone === 'muted'
					? 'm-0 mb-4 text-brand-muted text-sm'
					: 'm-0 mb-4 text-base text-brand-text'
			}
		>
			{children}
		</Text>
	)
}

/**
 * Bold emphasis inside a paragraph — a name, an organization. Pass it to
 * `t.rich`: `t.rich('…body', { strong: (chunks) => <EmailStrong>{chunks}</EmailStrong> })`.
 */
export function EmailStrong({ children }: EmailBlockProps): ReactElement {
	return <strong className="font-bold text-brand-text">{children}</strong>
}

/** Props of {@link EmailButton}. */
export type EmailButtonProps = EmailBlockProps & {
	href: string
}

/** The call to action: a dark, fully rounded pill with a bold label. */
export function EmailButton({
	children,
	href,
}: EmailButtonProps): ReactElement {
	return (
		<Section className="my-6">
			<Button
				className="box-border rounded-full bg-brand-primary px-7 py-3 text-center font-bold text-base text-brand-primary-foreground no-underline"
				href={href}
			>
				{children}
			</Button>
		</Section>
	)
}

/** A one-time code, large and spaced so it reads and copies at a glance. */
export function EmailCode({ children }: EmailBlockProps): ReactElement {
	return (
		<Section className="my-6 rounded-[16px] border border-brand-border border-solid bg-brand-background px-6 py-5 text-center">
			<Text className="m-0 font-bold font-mono text-[32px] text-brand-text leading-[40px] tracking-[8px]">
				{children}
			</Text>
		</Section>
	)
}
