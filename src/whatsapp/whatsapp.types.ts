import type { HttpClient } from '@turystack/nestjs-http'

import type { WhatsAppTransport } from '@/whatsapp/transports/transport.interface.js'
import type { WhatsAppComponent } from '@/whatsapp/whatsapp.define.js'
import type { WhatsAppTemplateSettings } from '@/whatsapp/whatsapp.settings.js'

/**
 * How the worker addresses one WhatsApp message (and how a test renders
 * one inline, through `/testing`).
 */
export type WhatsAppSendOptions = {
	/** The delivery's key (`whatsapp:<topic>:<recipient>:<identifier>`): never blank. */
	identifier: string
	/** Required: the lib never resolves a user's locale. */
	locale: string
	/**
	 * The recipient's number, international: `'+55 11 98765-4321'`,
	 * `'5511987654321'`. Spaces, dashes, dots and parentheses are dropped;
	 * what is left must be 8 to 15 digits with the country code.
	 */
	to: string
	/**
	 * Metadata gathered before the message was built — what the
	 * `WHATSAPP_METADATA` contributor added on `send`. They win over the
	 * contributor's values at delivery on a shared key.
	 */
	metadata?: Readonly<Record<string, string>>
	/** E-mail only — a WhatsApp message has no copies, sender or headers. */
	bcc?: never
	cc?: never
	from?: never
	headers?: never
	replyTo?: never
}

/**
 * Where a WhatsApp message goes — `WHATSAPP_DELIVERY`:
 *
 * - `local` (the default) — never calls Meta: the message is rendered into
 *   Meta's payload and kept in the process' local inbox
 *   (`WhatsAppOutbox`), printed with `printInMemoryMessages`;
 * - `meta` — sent through Meta's WhatsApp Cloud API;
 * - `kapso` — sent through Kapso, which serves the same API in front of the
 *   WhatsApp account connected to it.
 */
export type WhatsAppDelivery = 'kapso' | 'local' | 'meta'

/**
 * How the Cloud API transport retries one template's messages. The Cloud API
 * takes no idempotency key and deduplicates nothing — `biz_opaque_callback_data`
 * only comes back on a status webhook — so a retry after Meta took the
 * message sends it twice.
 */
export type WhatsAppDeliveryPolicy = {
	/** Attempts per message, the first included. Default `3`. */
	attempts?: number
	/**
	 * `'safe'` (default): retry only what Meta never took — a connection that
	 * never opened, a `408`, a `429` or a rate-limit code. A timeout or a 5xx
	 * fails at once and the queue's redelivery decides. `'unsafe'`: retry
	 * those too, accepting a duplicate — fine for a sign-in code, whose
	 * duplicate is the same code.
	 */
	retry?: 'safe' | 'unsafe'
	/**
	 * One attempt's ceiling. Default the transport's (10 s); an
	 * authentication template defaults to 5 s — a code that arrives late is
	 * worth little.
	 */
	timeoutMilliseconds?: number
}

/** The values the Cloud API transport needs. */
export type MetaWhatsAppOptions = {
	/** A system user's token with `whatsapp_business_messaging` — `WHATSAPP_ACCESS_TOKEN`. */
	accessToken: string
	/** Replaces the global `fetch` — a test's. Ignored when `http` is set. */
	fetch?: typeof fetch
	/** The Graph API version the transport calls. Default {@link WHATSAPP_GRAPH_API_VERSION}. */
	graphApiVersion?: string
	/**
	 * The `@turystack/nestjs-http` client the transport posts through — retry,
	 * timeout, circuit breaker, log line and metric. `NotificationsModule.forRoot`
	 * passes the `whatsapp_meta` client it registers; without one the
	 * transport calls `fetch` once, with only a timeout.
	 */
	http?: HttpClient
	/** The business number's id — `WHATSAPP_PHONE_NUMBER_ID`. */
	phoneNumberId: string
	/** First wait between two attempts, doubled each time, with jitter. Default 500 ms. */
	retryDelayMilliseconds?: number
	/** How long one call may take before it fails. Default 10 000 ms. */
	timeoutMilliseconds?: number
}

/** The values the Kapso transport needs: the Cloud API's, with Kapso's key. */
export type KapsoWhatsAppOptions = Omit<MetaWhatsAppOptions, 'accessToken'> & {
	/** The project's API key in Kapso — `KAPSO_API_KEY`. */
	apiKey: string
}

/** The `whatsapp` options of `NotificationsModule.forRoot`. */
export type WhatsAppChannelOptions = {
	/** `WHATSAPP_ACCESS_TOKEN` — required with `delivery: 'meta'`. */
	accessToken?: string
	/** `WHATSAPP_DELIVERY`. Unset: `'local'` — Meta is never called. */
	delivery?: WhatsAppDelivery
	/**
	 * With `local` delivery, the local AWS emulator (Floci, LocalStack) whose
	 * SES also files each message kept — to `<digits>@whatsapp.invalid`, the
	 * message as the local inbox kept it as the body — so a worker's message
	 * is read where the e-mail worker's are (`GET /_aws/ses`), and the test
	 * inbox of `@turystack/nestjs-testing` answers it. Unset:
	 * `AWS_ENDPOINT_URL` when it names this machine or a docker service, the
	 * variable the e-mail channel's SES client sends through; `false`: never.
	 * Needs `@aws-sdk/client-sesv2`. Ignored with `meta`, `kapso` and a
	 * `transport` passed in.
	 */
	emulator?: string | false
	/** Replaces the global `fetch` of the Cloud API transport — a test's. */
	fetch?: typeof fetch
	/** The Graph API version. Default {@link WHATSAPP_GRAPH_API_VERSION}, or `v24.0` with `kapso`. */
	graphApiVersion?: string
	/** `KAPSO_API_KEY` — required with `delivery: 'kapso'`. */
	kapsoApiKey?: string
	/** `WHATSAPP_PHONE_NUMBER_ID` — required with `delivery: 'meta'` and `'kapso'`. */
	phoneNumberId?: string
	/**
	 * Each template's name and languages for this environment, by template
	 * id: `{ 'iam.code': { name: 'acme_otp', languages: 'pt_BR,en_US,es' } }`.
	 * Wins over the variables a definition's `env` names and over what it
	 * writes. An id no WhatsApp template has fails the boot.
	 */
	templates?: Readonly<Record<string, WhatsAppTemplateSettings>>
	/** Replaces the transport `delivery` picks — the testing helper's. */
	transport?: WhatsAppTransport
}

/**
 * The Graph API version the Cloud API transport calls unless `graphApiVersion`
 * says otherwise. Pinned, so a Meta release never changes what is sent.
 */
export const WHATSAPP_GRAPH_API_VERSION = 'v27.0'

/**
 * What a contributor of metadata sees of a WhatsApp message being sent —
 * before it is queued, in the caller's context.
 */
export type WhatsAppMetadataInput = {
	/** The locale the caller passed, not yet resolved. */
	locale: string
	/** The properties as the caller passed them. */
	properties: Readonly<Record<string, unknown>>
	/** Template id. */
	template: string
	/** The recipient, digits only. */
	to: string
}

/**
 * Values added to every WhatsApp message the lib builds — what an
 * app provides under `WHATSAPP_METADATA`. Called synchronously inside
 * `notificationService.send`, in the caller's context — what it adds
 * travels on the event — and again in the worker for each message. They
 * are kept on the message the local inbox holds; Meta never receives them. Keys and
 * values are strings; it may return `{}`. A contributor that throws fails
 * the call.
 */
export type WhatsAppMetadataContributor = (
	message: WhatsAppMetadataInput,
) => Readonly<Record<string, string>>

/** A WhatsApp message ready for a transport: the template's values, addressed. */
export type WhatsAppMessage = {
	components: readonly WhatsAppComponent[]
	/** Meta's language code: `'pt_BR'`. */
	language: string
	/** The resolved locale. */
	locale: string
	/** Values of the `WHATSAPP_METADATA` contributor; never sent to Meta. */
	metadata: Readonly<Record<string, string>>
	/** The template's name in WhatsApp Manager. */
	name: string
	/** Template id — for logs and the local inbox. */
	template: string
	/** The recipient, digits only: `'5511987654321'`. */
	to: string
}

/** What `render` returns for a WhatsApp template: the values the message carries. */
export type RenderedWhatsApp = {
	components: readonly WhatsAppComponent[]
	language: string
	/** The resolved locale. */
	locale: string
	name: string
}
