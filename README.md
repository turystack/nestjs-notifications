<div align="center">
  <a href="https://tury.dev"><img src="https://tury.dev/logo.svg" alt="Turystack" width="88" height="88" /></a>
  <h1>@turystack/nestjs-notifications</h1>
  <p>Notifications for NestJS: one call reaches the inbox, e-mail, WhatsApp, push and realtime.</p>
  <p>
    <a href="https://www.npmjs.com/package/@turystack/nestjs-notifications"><img src="https://img.shields.io/npm/v/@turystack/nestjs-notifications" alt="npm version" /></a>
    <a href="https://github.com/turystack/nestjs-notifications/actions/workflows/typecheck.yml"><img src="https://github.com/turystack/nestjs-notifications/actions/workflows/typecheck.yml/badge.svg?branch=main" alt="Typecheck and Lint" /></a>
    <a href="https://github.com/turystack/nestjs-notifications/actions/workflows/tests.yml"><img src="https://github.com/turystack/nestjs-notifications/actions/workflows/tests.yml/badge.svg?branch=main" alt="Tests" /></a>
    <a href="https://github.com/turystack/nestjs-notifications/actions/workflows/build.yml"><img src="https://github.com/turystack/nestjs-notifications/actions/workflows/build.yml/badge.svg?branch=main" alt="Build" /></a>
    <a href="https://github.com/turystack/nestjs-notifications/actions/workflows/tests.yml"><img src="https://img.shields.io/badge/coverage-%E2%89%A585%25%20per%20file-brightgreen" alt="Coverage of at least 85% in every file" /></a>
    <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&amp;logoColor=white" alt="TypeScript" /></a>
    <a href="https://github.com/turystack/nestjs-notifications/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></a>
  </p>
  <p>
    <a href="https://tury.dev/libs/nestjs-notifications">Documentation</a> ·
    <a href="https://www.npmjs.com/package/@turystack/nestjs-notifications">npm</a> ·
    <a href="https://github.com/turystack/nestjs-notifications/issues">Issues</a>
  </p>
</div>

## What it solves

- **A typed topic** says the payload, the channels and who receives it.
- **One call, any channel:** `send` publishes, and a worker delivers.
- **Preferences respected**, except on a mandatory topic.
- **Each delivery once**, retried by the queue.
- **The routes of the inbox** are ready for each audience.

## Installation

```bash
pnpm add @turystack/nestjs-notifications --registry=https://registry.npmjs.org/
```

### Peer dependencies

```bash
pnpm add @nestjs/common @nestjs/core @react-email/render react react-dom react-email reflect-metadata zod @turystack/exceptions @turystack/nestjs-config @turystack/nestjs-events @turystack/nestjs-http @turystack/nestjs-i18n @turystack/nestjs-logger --registry=https://registry.npmjs.org/
```

E-mail transport, one of — needed where e-mail is delivered with an `email.from`: `@aws-sdk/client-sesv2` ≥ 3.910 (SES, the default) or `nodemailer` ≥ 10 (SMTP).

Optional, by entry:

- realtime publish: `@smithy/signature-v4`, `@smithy/hash-node`, `@aws-sdk/credential-provider-node`;
- `/postgresql`: `@turystack/nestjs-database`, `drizzle-orm`;
- `/contract`: `@turystack/nestjs-server`, `@turystack/query-dsl`;
- `/routes`: the same two plus `@turystack/nestjs-access`.

## Example

```ts
import { Injectable } from '@nestjs/common'
import { eventIdentifier } from '@turystack/nestjs-events'
import { defineTopic, NotificationService } from '@turystack/nestjs-notifications'
import { z } from 'zod'

export const shipmentDelivered = defineTopic({
  id: 'shipping.shipment_delivered',
  category: 'shipping',
  audience: 'customer',
  recipients: 'listed',
  payload: z.object({ product_name: z.string(), shipment_id: z.string() }),
  channels: {
    inApp: true,
    push: (_translate, payload) => ({
      title: 'Your order has arrived',
      body: payload.product_name,
      open: `/shipments/${payload.shipment_id}`,
    }),
  },
})

@Injectable()
export class DeliverShipmentUseCase {
  constructor(private readonly notificationService: NotificationService) {}

  execute(shipment: { shipment_id: string; product_name: string; user_id: string }) {
    this.notificationService.send(shipmentDelivered, {
      identifier: eventIdentifier(shipment.shipment_id),
      payload: {
        product_name: shipment.product_name,
        shipment_id: shipment.shipment_id,
      },
      recipient_user_ids: [shipment.user_id],
    })
  }
}
```

## Overview

Notifications for NestJS — one lib for everything that tells a person something: the in-app inbox, e-mail, WhatsApp, push and realtime.

- **Topics** — `defineTopic` declares a typed payload (zod), the channels a notification goes out on (a channel left out is never sent) and who it goes to: `recipients: 'team'` (the organization's or the workspace's team), a domain's group (`defineNotificationRecipients({ id, input, resolve })`, resolved in the worker after the commit) or `'listed'` (the ids and contacts the fact fixes); `notifyActor: false` leaves the actor out.
- **One call** — `notificationService.send(topic, { identifier, payload, organization_id?, workspace_id?, actor_user_id?, … })` takes what the topic's recipients form needs — the scope of a team, a group's `recipients_input`, a listed topic's `recipient_user_ids` / `recipient_contacts` — typed per topic, validates on the spot and publishes `NotificationRequested` through `@turystack/nestjs-events` (outbox in the transaction, out after the commit). Never awaited.
- **One worker** — `NotificationHandler` resolves the people (a team through the app's `NotificationRecipientsPort`, a group through the domain's resolver, the listed ids), applies their preferences (a mandatory topic ignores them), records the inbox row once per fact, tells the open inbox over realtime, and delivers e-mail, WhatsApp and push — each delivery once, keyed `<channel>:<topic>:<recipient>:<identifier>`, retried by the queue.
- **E-mail** (`/email`) — react-email templates in one branded layout, translated with use-intl through nestjs-i18n, sent by SES or SMTP; without a sender address, kept in memory for `EmailOutbox`.
- **WhatsApp** (`/whatsapp`) — Meta Cloud API template messages; `WHATSAPP_DELIVERY=local` (the default) keeps them in `WhatsAppOutbox`.
- **Push** (`/push`) — APNs over HTTP/2 with token authentication and FCM HTTP v1 with a service account, routed by the device's platform; `PUSH_DELIVERY=local` (the default) keeps pushes in the local outbox.
- **Realtime** (`/realtime`) — AppSync Events: publish signed with IAM to `/user/{user_id}` and to rooms (`/chat/conversation/{id}`), `RealtimeService` for events that are no notification, realtime-only topics (`chat.typing`) sent straight from `send`, and the WebSocket's Lambda authorizer.
- **Stores** — the inbox, deliveries, preferences and push devices are ports, each provided under its token; `/postgresql` ships the tables and the stores, and without them the lib keeps each in memory.
- **Organizations** — a notification carries its `organization_id` and `actor_user_id`; a console's inbox lists one organization's rows (`organization: 'session'`), a member may filter by one (`'query'`), and a person's switches of an organization override their own. `NotificationInboxService.countsMany` answers the badge of several organizations in one statement. A switch belongs to an app: one category in two apps is two switches, unless the topic is of every app.
- **Alerts** — what is open to do right now, always calculated, never stored: `defineNotificationAlert` declares a kind for one app or several (`audiences`, ids unique per app), `defineNotificationAlertSource` a domain's one SQL statement for its kinds (drizzle `sql`, PostgreSQL) whose rows may carry their own `level`, `NotificationAlertService` runs the sources in parallel and answers critical → warning → info.
- **Routes** (`/contract`, `/routes`) — the inbox (read, unread, dismiss, unarchive; filtered by `archived_only`, `category`, `created_at` and `search`), preferences (the optional switches, and the mandatory topics apart in `always`), push devices and alerts, per audience; the project names each route it serves and the permission of each (`permissions: { listNotifications: 'console:notification.read', … }`, typed by its own key union). Given the `topics` and `alertSources`, each app's document names its topics, categories and alerts as enums.

It replaces `@turystack/nestjs-messaging` and `@turystack/nestjs-email`.

## Entries

| Entry | Content |
|---|---|
| `@turystack/nestjs-notifications` | `defineTopic`, `defineNotificationAlert`, `defineNotificationAlertSource`, `NotificationAlertService`, `NotificationService`, `RealtimeService`, `NotificationsModule`, `NotificationRequested`, `NotificationHandler`, the person-side services, the ports and their tokens, the realtime channel helpers, `notificationsEnvironmentSchema`, preference helpers, errors |
| `/email` | `defineEmail`, the layout, `EmailOutbox`, `EMAIL_HEADERS` |
| `/whatsapp` | `defineWhatsApp`, `defineWhatsAppAuthentication`, `WhatsAppOutbox`, `WHATSAPP_METADATA` |
| `/push` | `ApnsPushSender`, `FcmPushSender`, `PlatformPushSender`, `createPushSender` |
| `/realtime` | `AppSyncRealtimePublisher`, `createRealtimeAuthorizer`, `createRealtimeAuthorizerHandler`, `RealtimeService`, the channel helpers |
| `/postgresql` | `notificationTables`, the PostgreSQL stores and alert query runner, `NotificationsPostgresqlModule` (PostgreSQL 15+) |
| `/contract` | `defineNotifications` (the domains and what each app serves, in one declaration), `notificationRoutes`, `notificationDocument` and the routes' schemas |
| `/routes` | `NotificationRoutesModule` |
| `/testing` | `createNotificationsTestingModule` and the in-memory store or outbox of every channel |
| `/architecture` | topics, templates and alerts for the architecture document |

## Architecture

Every `defineTopic`, `defineEmail`, `defineWhatsApp`,
`defineWhatsAppAuthentication` and `defineNotificationAlert` also records a plain summary for the
project's architecture document, read through
`@turystack/nestjs-notifications/architecture`:

- `notifications` — `{ id, category, audience, mandatory, recipients, channels, delivery, templates }` (`recipients`: `'team'`, `'listed'`, the group's id, or `null` for a realtime-only topic); `delivery` is `'realtime-only'` for a topic whose only channel is `realtime` (sent straight from `send`) and `'queued'` otherwise;
- `emails` — `{ id, languages, topics }`;
- `whatsapp` — `{ id, name, category, languages, env?, topics }`: `name` is the
  template's name in WhatsApp Manager, `category` is `'authentication'` for
  `defineWhatsAppAuthentication` and `null` otherwise, `languages` are
  Meta's codes. A name and languages set per environment are described by
  `env: { name, languages }`, the **names** of the variables that hold them;
- `alerts` — `{ id, level, audiences, category }`, one per `defineNotificationAlert`; `level` is the default, `null` when every row carries its own.

The locales are the ones `I18nModule.forRoot` (`@turystack/nestjs-i18n`)
recorded in the same process, read from
`globalThis[Symbol.for('@turystack/nestjs-i18n:architecture')]`.

```ts
import { describeArchitecture } from '@turystack/nestjs-notifications/architecture'

describeArchitecture() // [{ section: 'notifications', … }, { section: 'emails', … }, { section: 'whatsapp', … }]
```

The registry lives on `globalThis` (`Symbol.for('@turystack/nestjs-notifications:architecture')`).
Only what the process imported is described. No payload schema, render, push
text or environment value is recorded. `resetNotificationsArchitecture()`
empties it (tests).

## Documentation

Options, API reference and examples: `src/NOTIFICATIONS.md`.

## Development

```bash
pnpm install --registry=https://registry.npmjs.org/
pnpm typecheck
pnpm check
pnpm test
pnpm services:up   # Postgres on 5442, in docker
pnpm test:e2e      # a real Postgres 15+ at TEST_DATABASE_URL; fails when none answers
pnpm services:down
pnpm build
```

## License

[MIT](https://github.com/turystack/nestjs-notifications/blob/main/LICENSE) © Turystack
