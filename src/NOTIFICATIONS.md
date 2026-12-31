# Notifications

One lib for everything that tells a person something: the in-app inbox, e-mail (react-email templates, SES or SMTP), WhatsApp (Meta Cloud API template messages), push and realtime. A use-case declares nothing but a **topic** and calls `notificationService.send` — one `publish` of `NotificationRequested` through `@turystack/nestjs-events`; the worker resolves the people, applies their preferences and delivers each channel once.

| Entry | Content |
|---|---|
| `@turystack/nestjs-notifications` | `defineTopic`, `defineNotificationAlert`, `defineNotificationAlertSource`, `NotificationService`, `RealtimeService`, `NotificationsModule`, `NotificationsSenderModule`, `NotificationRequested`, `NotificationHandler`, the person-side services (`NotificationInboxService`, `NotificationPreferenceService`, `NotificationPushDeviceService`, `NotificationAlertService`), the ports (recipients, inbox, deliveries, preferences, push devices, push sender, realtime publisher, alert query runner), the realtime channel helpers, `notificationsEnvironmentSchema`, preference helpers, errors |
| `/email` | `defineEmail`, the layout components, `EmailOutbox`, SES/SMTP types, `EMAIL_HEADERS` |
| `/whatsapp` | `defineWhatsApp`, `defineWhatsAppAuthentication`, `WhatsAppOutbox`, the Cloud API transport, `WHATSAPP_METADATA` |
| `/push` | `ApnsPushSender` (HTTP/2, token authentication), `FcmPushSender` (HTTP v1, a service account), `PlatformPushSender`, `createPushSender`, `PushProviderError` |
| `/realtime` | `AppSyncRealtimePublisher` (HTTP publish signed with IAM), `createRealtimeAuthorizer` (the WebSocket's Lambda authorizer), `createRealtimeAuthorizerHandler` (the same, over `nestjs-access`'s session and permissions), `RealtimeService`, the channel helpers |
| `/postgresql` | `notificationTables`, the four PostgreSQL stores, the alert query runner, `NotificationsPostgresqlModule` |
| `/contract` | `defineNotifications`, `notificationRoutes` (inbox, preferences, push devices, alerts per audience), `notificationDocument` and the wire schemas |
| `/routes` | `NotificationRoutesModule`: the controllers of those routes |
| `/testing` | `createNotificationsTestingModule` and the in-memory store or outbox of every channel |
| `/architecture` | topics, e-mail and WhatsApp templates, alerts for the architecture document |

## How a notification travels

```
use-case ──send(topic, { identifier, payload, organization_id, workspace_id, actor_user_id, …the topic's recipients form })──▶ NotificationRequested (outbox, after the commit)
                                                                              │
worker: NotificationHandler ◀────────────────────── queue (maxReceive, DLQ) ◀┘
  1. recipients — as the topic declares: 'team' (NotificationRecipientsPort, who holds the topic's permission) · a group (the domain's resolver, then the port) · 'listed' (ids and contacts); less the actor when notifyActor: false
  2. preferences — category × channel, of the topic's audience only, the organization's over the person's own; a mandatory topic ignores them
  3. per person: inbox row (once per fact) → realtime → e-mail → WhatsApp → push (each device)
     each delivery claimed in the delivery store as <channel>:<topic>:<recipient>:<identifier>
```

- `send` validates synchronously — the topic is registered, the identifier is usable, the payload passes the topic's schema **and** each channel template's — and returns `void`, never awaited. Inside a `@Transactional()` method the event rides the outbox and leaves after the commit; a rollback sends nothing. The flush is `nestjs-events`' own.
- The payload is the one of the moment of `send`: the inbox keeps it and never rereads the domain.
- Every delivery is tried, whatever the provider refused. A failed one throws after the others ran, so the record is retried; what went already is skipped then (the delivery store answers `sent`). After `maxReceive`, the record lands in the handler's DLQ with the failed deliveries recorded as `failed`.
- An error of the database, the queue or realtime is thrown as it is, and the queue delivers the record again: infrastructure is assumed to be there (`ARC-RES-9`).
- Between two attempts, the people are read again: who joined a group or a team receives, who lost the permission does not. Who already got it is skipped by the key.
- A push token a provider refused for good marks the device (`invalidated_at`) and does not fail the run.

## Topics: `defineTopic`

```ts
// domains/shipping/src/notifications/shipment-delivered.topic.ts
import { defineTopic } from '@turystack/nestjs-notifications'

import { shipmentDeliveredEmail } from './emails/shipment-delivered.email.js'

export const shipmentDelivered = defineTopic({
  id: 'shipping.shipment_delivered',
  category: 'shipping',
  audience: 'customer',
  mandatory: false,
  recipients: 'listed',            // 'team' (with permission: 'console:shipment.read') · 'listed' · a group (defineNotificationRecipients)
  notifyActor: true,               // false: the actor is left out of the recipients
  payload: z.object({ shipment_id: z.string(), product_name: z.string() }),
  channels: {
    inApp: true,
    email: { template: shipmentDeliveredEmail },
    push: (translate, payload) => ({
      title: translate('shipping.shipment_delivered.title'),
      body: payload.product_name,
      open: `/shipments/${payload.shipment_id}`,
    }),
    realtime: true,
  },
})
```

- Each domain declares its own topics and the templates they use, side by side: `domains/<domain>/src/notifications/<name>.topic.ts`, listed by `<domain>.topics.ts` for `forRoot({ topics })`, with `emails/<name>.email.tsx` and `whatsapp/<name>.whatsapp.ts` beside them. The topic is the one file that imports its templates; the operation imports the topic only. There is no shared templates package, and a domain never imports another domain's topics or templates.
- `id` is `domain.name`, lowercase; `category` groups the preferences (one switch per category and channel of an app — two apps using one category keep separate switches); `audience` says which app shows it and filters each audience's inbox (unset: every app); `mandatory: true` ignores the person's choices (security, billing) and has no switch — the preferences list it in `always`.
- `recipients` says who it goes to, once, on the topic — never the call: see [Recipients](#recipients). Required on every topic but a realtime-only one (which refuses it); anything else fails at import. `permission` narrows a `'team'` topic to who holds that key. `notifyActor: false` leaves the send's `actor_user_id` out of whoever the recipients resolve to.
- A channel left out is never sent: a chat message is only `push`. At least one channel; `email.template` must come from `defineEmail`, `whatsapp.template` from `defineWhatsApp`, `push` is a function — anything else fails at import.
- `push` receives the strict `t` of the person's locale (`nestjs-i18n`) and the parsed payload; it is rendered once per person, then sent to each active device of the app that shows the topic.
- `realtime` publishes `{ type: 'notification.created', topic, category, audience, notification_id, organization_id, workspace_id }` to the person's channel `/user/{user_id}` (the id encoded for AppSync: `usr_1` → `usr-1`) — never the payload. With `inApp`, only when the row was created now; without it, on every run.
- **Realtime-only topics.** A topic whose only channel is `realtime` (`chat.typing`) never goes through the event bus, the outbox or the worker: `send` publishes it at once, to a room — see [Realtime-only topics](#realtime-only-topics).

## Recipients

A topic declares its recipients in one of three forms, and that form decides what `send` takes — the typing refuses the fields of another form, and `send` refuses them again at run time (`notifications.recipients_invalid`, `reason` `listed_only` / `group_only`).

| `recipients` | Who | `send` takes |
|---|---|---|
| `'team'` | the team of the send's workspace when it names one, else of its organization, only who holds the topic's `permission` — `NotificationRecipientsPort.findWorkspaceTeam` / `findOrganizationTeam` | `organization_id` and/or `workspace_id` (at least one; neither → `team_scope`) |
| a group (`defineNotificationRecipients`) | the user ids the domain's resolver answers for the group's input, read in the worker after the commit, then `findUsers` | `recipients_input` — the group's `input` schema, checked on `send` (`payload_invalid`, `recipients_input.*`); missing → `recipients_input` |
| `'listed'` | the people the fact itself fixes (the customer of a shipment) and contacts without an account (a sign-in code) | `recipient_user_ids` and/or `recipient_contacts` (at least one entry; none → `empty`) |

```ts
// domains/shipping/src/notifications/warehouse-customers.recipients.ts
@Injectable()
export class WarehouseCustomersRecipients
  implements NotificationRecipientsResolver<{ warehouse_id: string }>
{
  constructor(private readonly shipmentRepository: ShipmentRepository) {}

  async resolve(input: { warehouse_id: string }, scope: NotificationRecipientsScope) {
    const shipments = await this.shipmentRepository.findWaiting(input.warehouse_id)
    return shipments.map((shipment) => shipment.customer_user_id)
  }
}

export const warehouseCustomers = defineNotificationRecipients({
  id: 'shipping.waiting_customers',
  input: z.object({ warehouse_id: z.string() }),
  resolve: WarehouseCustomersRecipients,   // registered in the domain's module: providers: [WarehouseCustomersRecipients]
})

export const warehouseClosed = defineTopic({
  id: 'shipping.warehouse_closed',
  category: 'shipping',
  audience: 'customer',
  recipients: warehouseCustomers,
  notifyActor: false,
  payload: z.object({ warehouse_name: z.string() }),
  channels: { inApp: true },
})
```

- **A team topic's `permission`.** The key a member must hold to be notified (`permission: 'console:payout.read'`), usually the one that reads the resource the notice opens. Optional; refused on the other forms, by the typing and at import, and so is a value that is no `subject:action` key.
  - The worker hands it to the port (`findOrganizationTeam({ organization_id, permission })`, `findWorkspaceTeam({ workspace_id, permission })`; `null` without one), and the port answers only who holds it, by the same rule as the app's access check. The lib knows no roles. It is read on delivery: a permission taken between the commit and the delivery counts.
  - A team search that finds nobody logs the warning `notification team empty` (`topic`, `permission`, `organization_id`, `workspace_id`, `mandatory`, `owners`). A **mandatory** topic then goes to `findTeamOwners({ organization_id, workspace_id })`, who answers for the organization whatever they hold; an optional one reaches no one. The actor left out by `notifyActor: false` does not count as nobody.
  - `assertTopicPermissions(topics, catalogue)` fails naming every team topic without a permission or with one the project's catalogue does not have — for the project's test.
- A group's resolver runs in the worker, never in the use-case's transaction: `send` only checks the input and publishes `{ kind: 'group', group, input }`. It receives the parsed input and the notification's scope (`organization_id`, `workspace_id`) and answers user ids; blanks and repeats are dropped, a person the port does not return is skipped.
- **Fail-fast.** A topic pointing at a group whose provider no module registers fails the boot (`onApplicationBootstrap`) of the process that delivers — the one with the `NotificationHandler`, or one whose publisher delivers in-process (`receiveLocally`) — naming the group, its provider class and the topics that send to it. A process that only sends (the API, a consumer) resolves nothing and needs no resolver. Two different groups under one id fail everywhere. `createNotificationsTestingModule` takes `recipientGroups: [{ group, resolver }]` and fails the same way when one is missing.
- A contact — `{ email, locale }` and/or `{ phone, locale }` — is someone without an account (a sign-up code, an invitation): reached by e-mail and WhatsApp only, without preferences, and only through a `'listed'` topic.

## Sending: `notificationService.send`

```ts
// recipients: 'team'
this.notificationService.send(shipmentOverdue, {
  identifier: eventIdentifier(shipment.shipment_id),
  payload: { shipment_id: shipment.shipment_id, product_name: product.name },
  organization_id: shipment.organization_id,
  workspace_id: shipment.workspace_id,       // the location's team; unset, the organization's
  actor_user_id: actor.user_id,              // optional: who caused it
})

// recipients: warehouseCustomers (a group)
this.notificationService.send(warehouseClosed, {
  identifier: eventIdentifier(warehouse.warehouse_id, warehouse.updated_at),
  payload: { warehouse_name: warehouse.name },
  recipients_input: { warehouse_id: warehouse.warehouse_id },
  organization_id: warehouse.organization_id,
})

// recipients: 'listed'
this.notificationService.send(shipmentDelivered, {
  identifier: eventIdentifier(shipment.shipment_id),
  payload: { shipment_id: shipment.shipment_id, product_name: product.name },
  recipient_user_ids: [shipment.customer_user_id],
  organization_id: shipment.organization_id,
})
this.notificationService.send(iamCodeRequested, {
  identifier: eventIdentifier(code.code_id),
  payload: { code: code.value },
  recipient_contacts: [{ email: input.email, locale: input.locale }],
})
```

- `identifier` is the fact the notification announces, derived from it (`eventIdentifier`), never generated: every inbox row (`<topic>:<user_id>:<identifier>`) and delivery (`<channel>:<topic>:<recipient>:<identifier>`) is keyed by it, so a retried use-case notifies once. On the bus the event's own identifier carries the topic too (`<topic>:<identifier>`), because the outbox keeps one event per name and identifier: two topics may announce one record with the same `identifier` and both go out.
- `organization_id` is the organization the notification belongs to: a console's or a management app's inbox lists one organization's rows (and those of none), and the person's switches of that organization override their own. For a `'team'` topic it is also whose team, unless `workspace_id` names a location.
- `actor_user_id` is who caused it (who invited, who paid), kept on the row; `null` for none. A topic with `notifyActor: false` leaves them out of its recipients.
- Errors, all before anything is published: `notifications.topic_unknown`, `notifications.payload_invalid` (`paths`, never values; `email.*` / `whatsapp.*` when a template refused, `recipients_input.*` when the group's schema did), `notifications.recipients_invalid` (`reason`), `notifications.publisher_missing`.

## The worker: `NotificationHandler`

```ts
// apps/workers/src/notifications/send-notification.handler.ts
@Handler('eventbridge-sqs', { event: NotificationRequested }, { queue: { maxReceive: 4 } })
class SendNotificationHandler extends NotificationHandler {}
```

The lib ships it undecorated: a `@Handler` in the lib would register a lambda in every process that imports it. In a test with `PublisherTestingModule` the module is its own consumer: `send` runs the worker in-process after the commit.

## Ports and stores

| Port | Token | Without one |
|---|---|---|
| `NotificationRecipientsPort` | the `recipients` option (a class of the app) | the worker fails `notifications.recipients_unavailable` when it must resolve people |
| `NotificationInboxStore` | `NOTIFICATION_INBOX_STORE` | memory |
| `NotificationDeliveryStore` | `NOTIFICATION_DELIVERY_STORE` | memory — a redelivery to another instance sends again |
| `NotificationPreferenceStore` | `NOTIFICATION_PREFERENCE_STORE` | memory: every channel on |
| `NotificationPushDeviceStore` | `NOTIFICATION_PUSH_DEVICE_STORE` | memory |
| `NotificationPushSender` | `NOTIFICATION_PUSH_SENDER` | the `push` option's senders, else the local push outbox |
| `NotificationRealtimePublisher` | `NOTIFICATION_REALTIME_PUBLISHER` | the `realtime` option's AppSync publisher, else the local realtime outbox |

- Each token is looked up across the app on first use, like `EMAIL_HEADERS`; the ones left in memory are said in one warning, `notifications kept in this process' memory (…)` — never at boot.
- A delivery is **claimed** before it is sent: the first claim creates it (`sending`, with a lease of 60 s until `lease_expires_at`); a claim of a `sent` one answers `sent` (skipped); of one another worker holds, `busy` (`notifications.delivery_busy`, retried later); of a `failed` one or an expired lease, `claimed` again (`attempts` + 1).
- `effectivePreferences(topics, stored)` and `notificationPreferenceCatalog(topics)` give the switches the preference routes return: one per category and channel (`in_app`, `email`, `whatsapp`, `push`) some **optional** topic declares, on unless turned off — every switch is optional. `notificationPreferenceAlways(topics)` lists the mandatory topics apart, `{ topic, category, channels }`: the routes answer them as `always`, and `PATCH` refuses a pair that is no switch of the audience's catalog (`notifications.preference_invalid`, 400; `reason` `mandatory` when only a mandatory topic offers it, else `unknown`).
- `assertTopicCategories(topics, { console: ['billing', …], customer: [...] })` fails naming every topic whose category its app does not allow (a topic of every app must use one every audience allows; an audience the map lacks fails) — for the project's test.
- **Preferences and permissions.** `NotificationPreferenceService` takes `can(permission)`: a team topic whose `permission` the person does not hold gives no switch and no `always` line, since they are never sent it. The routes answer `can` with `AccessService` over the session's profile, so it costs no query. `PATCH` takes any switch of the app's catalog, also one the person holds no permission for: it is saved and left out of the answer, so switches just read never fail when a permission is taken meanwhile, and the old choice counts again when the permission comes back.
- **Preferences per app.** A choice is stored with the `audience` of the topics it silences (`null`: the topics of every app), and the worker applies to a topic only the choices of that topic's own `audience`. Turning `shipping` off in the customer app says nothing of `shipping` in the console, for the same person.
  - A category whose optional topics have no `audience` (a chat) has one switch, stored with `audience` null, whichever app changes it: the topic is one, so the switch is one.
  - A category and channel offered by optional topics of the app **and** of every app is one switch over two keys: `update` writes both, and `list` shows it on only when both are. Turning it off therefore also turns the every-app topics off in the other apps.
- **Preferences per organization.** A choice is the person's own (`organization_id` null) or one organization's, which overrides the own one there (`overridePreferences`), audience by audience. The worker reads the person's own and those of the notification's organization; the preference routes of an audience whose organization comes from the session read and save that organization's. **Send the `organization_id`** of every topic such an app switches, also beside a `workspace_id` (which still picks the team): without it the worker reads the person's own choices only, and the organization's is ignored.

## Realtime

Realtime runs on AppSync Events: one Event API with two namespaces, `user` and `chat`. The API and the workers publish over HTTP, signed with IAM. The apps subscribe over the WebSocket, and a Lambda authorizer checks each connect and subscribe.

### Channels

A channel is the full AppSync path, and its first segment is the namespace. The lib never puts anything in front of it.

| Channel | Namespace | Who subscribes |
|---|---|---|
| `/user/{user_id}` — `userRealtimeChannel(user_id)` | `user` | only that person |
| `/chat/conversation/{id}` — `realtimeChannel('chat', 'conversation', id)` | `chat` | whoever the app's `authorizeSubscribe` allows |

- AppSync takes at most 5 segments, each at most 50 characters, of letters, digits and dashes (`REALTIME_CHANNEL_MAX_SEGMENTS`, `REALTIME_SEGMENT_MAX_LENGTH`).
- So `realtimeChannel(...)` writes the `_` of a prefixed id as `-` (`usr_00Vd…` → `usr-00Vd…`), and `decodeRealtimeSegment` turns it back. A channel that breaks the rules throws `notifications.realtime_channel_invalid`.
- `realtimeNamespaceOf(channel)` reads the first segment.

### Realtime-only topics

A topic whose only channel is `realtime` is realtime-only. `send` publishes it once, to a room, as soon as it is called:

```ts
export const chatTyping = defineTopic({
  id: 'chat.typing',
  category: 'chat',
  payload: z.object({ conversation_id: z.string(), user_id: z.string() }),
  channels: { realtime: true },
})

this.notificationService.send(chatTyping, {
  identifier: eventIdentifier(conversation.conversation_id, user.user_id),
  channel: realtimeChannel('chat', 'conversation', conversation.conversation_id),
  payload: { conversation_id: conversation.conversation_id, user_id: user.user_id },
})
```

- Nothing goes through `NotificationRequested`, the outbox or the worker, and the process needs no publisher. An API that runs on Lambda registers `PublisherModule` all the same: the function waits for the sends through it.
- The event is `{ type: 'notification.realtime', topic, category, audience, payload, workspace_id }`. Its `payload` is the one the topic's schema parsed.
- The topic declares no `recipients`; `send` takes `channel` and refuses `recipient_user_ids`, `recipient_contacts` and `recipients_input` (`notifications.recipients_invalid`, `reason: 'realtime_only'`). Any other topic refuses `channel` (`reason: 'channel'`).
- The payload is still checked first (`notifications.payload_invalid`), and so is the channel (`notifications.realtime_channel_invalid`).
- Delivery is best effort. The publish is never awaited, and a failure is logged as `realtime publish failed` (`channel`, `type`, `publisher`, `cause`, `topic`, `identifier`) and never thrown. A Lambda waits for the sends in flight before it returns.
- The architecture document marks such a topic `delivery: 'realtime-only'`. Every other topic is `delivery: 'queued'`.

### `RealtimeService`

`RealtimeService` publishes an event that is no notification, such as a new message in a room, with the same fire-and-forget behaviour:

```ts
this.realtimeService.publish(
  realtimeChannel('chat', 'conversation', message.conversation_id),
  { type: 'message.created', conversation_id: message.conversation_id, message_id: message.message_id },
)
```

- The event is an object with a non-empty `type`. A missing `type` or a bad channel throws `notifications.realtime_channel_invalid` at once.
- **A room's events carry ids only, never a message's text.** AppSync keeps an accepted subscription until the socket closes, so someone removed from a room keeps hearing it until the app reconnects. The app reads the rest through the API, which checks membership on every read.

### The publisher: `realtime` in `forRoot`

```ts
realtime: realtimeOptionsOf({
  REALTIME_EVENTS_ENDPOINT: config.get('REALTIME_EVENTS_ENDPOINT'),
  REALTIME_EVENTS_NAMESPACES: config.get('REALTIME_EVENTS_NAMESPACES'),
  REALTIME_EVENTS_REGION: config.get('REALTIME_EVENTS_REGION'),
}),
```

| `realtime` option | Description |
|---|---|
| `endpoint` | `REALTIME_EVENTS_ENDPOINT`: any `http://` or `https://` URL ending in `/event`, like an AWS SDK `endpoint` override. On AWS, `https://<id>.appsync-api.<region>.amazonaws.com/event`; locally, the emulator's `http://<emulator>:4580/event`. Unset or blank: the local realtime outbox |
| `namespaces` | `REALTIME_EVENTS_NAMESPACES`: the namespaces the API declares. When set, a channel of any other namespace is refused before the call (`namespace_unknown`) |
| `region` | `REALTIME_EVENTS_REGION`: the signing region. Default: read from the endpoint's AWS host. Any other host (an emulator, a custom domain) needs it |
| `credentials` | Default: the AWS SDK's default provider chain (the task role on ECS, the function's role on Lambda) |
| `timeoutMilliseconds` | One publish's budget. Default 5 s |

- **Request.** `POST <endpoint>` with `{ "channel": "/chat/conversation/cnv-1", "events": ["<event as JSON>"] }`, signed SigV4 for the service `appsync` in the region. Plain `http://` is signed the same way.
- **Region.** `region` when set, else the one in the endpoint's AWS host (`<id>.appsync-api.<region>.amazonaws.com`). The boot fails when neither gives one.
- **Response.** AppSync answers 200 with `{ successful, failed }`. An event listed under `failed` throws (`event_failed`). So does another status (`http_<status>`). Each is a `RealtimePublishError`.
- **Peers.** The signer comes from `@smithy/signature-v4` and `@smithy/hash-node`, and the credentials from `@aws-sdk/credential-provider-node`. All three are optional peers, loaded on the first publish.
- **Precedence.** A provider under `NOTIFICATION_REALTIME_PUBLISHER` wins over `realtime`. Without either, the local outbox keeps every event (`MemoryNotificationRealtimePublisher`, read in `/testing`).

### The authorizer: `createRealtimeAuthorizer`

```ts
// apps/workers/src/realtime-authorizer.ts → dist/realtime-authorizer.mjs
export const handler = createRealtimeAuthorizer({
  verifyToken: async (token) => sessions.verify(token),        // { user_id } | null
  authorizeSubscribe: async ({ user_id, namespace, channel }) =>
    namespace === 'chat' && chatRooms.isMember(user_id, decodeRealtimeSegment(channel.split('/')[3])),
  ttlSeconds: 60,
})
```

- **Connect** (`EVENT_CONNECT`): authorized when `verifyToken` names a person. The token is the `Authorization` the app sent, with any `Bearer ` prefix dropped. The answer carries `handlerContext: { user_id }`.
- **Subscribe** (`EVENT_SUBSCRIBE`): the token is checked again, then the channel AppSync passes in `requestContext.channel`, namespace first.
  - In the `user` namespace, only the person's own `/user/{user_id}` is allowed.
  - In any other namespace, the answer is `authorizeSubscribe({ user_id, namespace, channel })`. Without that option, the subscribe is refused.
  - A wildcard is always refused, and so is a channel whose namespace differs from `requestContext.channelNamespaceName`.
- **Publish** (`EVENT_PUBLISH`): always refused. Only the API and the workers publish, with IAM.
- **`ttlSeconds`** becomes `ttlOverride`, how long AppSync may reuse an answer. Keep it short, because a member who left a room keeps their answer until it expires. Unset, the API's own setting applies, and `@turystack/infra` caches nothing.
- **Revoked sessions.** A revoked session fails its next connect or subscribe. A socket already open stays until the token's lifetime ends or the app reconnects.

## Push

```ts
push: pushOptionsOf({
  PUSH_DELIVERY: config.get('PUSH_DELIVERY'),
  APNS_KEY_ID: config.get('APNS_KEY_ID'),
  APNS_TEAM_ID: config.get('APNS_TEAM_ID'),
  APNS_PRIVATE_KEY: config.get('APNS_PRIVATE_KEY'),
  APNS_BUNDLE_IDS: config.get('APNS_BUNDLE_IDS'),
  APNS_ENVIRONMENT: config.get('APNS_ENVIRONMENT'),
  FCM_SERVICE_ACCOUNT: config.get('FCM_SERVICE_ACCOUNT'),
}),
```

| `PUSH_DELIVERY` | Sender |
|---|---|
| Unset or `local` | The local push outbox (`MemoryNotificationPushSender`). Nothing is sent |
| `live` | `PlatformPushSender`: APNs for devices registered as `apns`, FCM for `fcm`. Each is built when its key is set. The boot fails with neither |

- **APNs (`ApnsPushSender`)**
  - Transport: HTTP/2 with `node:http2`, one connection reused, to `api.push.apple.com` or, with `APNS_ENVIRONMENT=sandbox`, `api.sandbox.push.apple.com`.
  - Token authentication: an ES256 JWT (`kid` the key id, `iss` the team id, `iat`) signed with the `.p8` key, renewed every 50 minutes. Apple refuses a token older than an hour.
  - Request: `POST /3/device/<token>` with `apns-topic` (the bundle id of the device's app, from `APNS_BUNDLE_IDS`), `apns-push-type: alert`, `apns-priority: 10`, and `{ aps: { alert: { title, body }, sound: 'default' }, notification_id, open, topic }`.
  - Answers: `200` is `sent`, with the `apns-id`. `410`, `BadDeviceToken` and `Unregistered` are `invalid_token`. Anything else throws, and `ExpiredProviderToken` also drops the token held.
- **FCM (`FcmPushSender`)**
  - Request: `POST https://fcm.googleapis.com/v1/projects/<project_id>/messages:send` with `{ message: { token, notification: { title, body }, data: { topic, notification_id?, open? } } }`.
  - Credentials: the bearer token comes from the service account, an RS256 JWT assertion exchanged at `https://oauth2.googleapis.com/token` with the scope `firebase.messaging`. It is kept until one minute before it expires.
  - Answers: `UNREGISTERED` is `invalid_token`, and so is `INVALID_ARGUMENT` when it is about the token (a violation on `message.token`, or Google saying the registration token is not valid). Anything else throws, and a 401 also drops the token held.
- **Failures.** A thrown failure is a `PushProviderError`, named by the provider's code (`ServiceUnavailable`, `UNAVAILABLE`, `timeout`, `unreachable`, `not_configured`). The worker retries the delivery. `invalid_token` marks the device and does not fail the run.
- **Which app.** A device keeps the audience of the route that registered it. A push goes only to the devices of the app that shows the topic (`audience` of the topic), and a topic of every app goes to all of them. An app that shows the topics of another audience says so in `topicAudiences`, as in its routes: `push: { ...pushOptionsOf({ … }), topicAudiences: { management: 'console' } }`.
- **Precedence.** A provider under `NOTIFICATION_PUSH_SENDER` wins over `push`.

## PostgreSQL stores (`/postgresql`)

```ts
import { notificationTables, NotificationsPostgresqlModule } from '@turystack/nestjs-notifications/postgresql'

export const databaseSchema = defineDatabaseSchema((schema) => ({
  ...notificationTables(schema),
}))

@Module({ imports: [DatabaseModule.register(…), NotificationsPostgresqlModule.register(), AcmeNotificationsModule] })
```

| Table | Key | Unique | What |
|---|---|---|---|
| `notification` | `notification_id` (`ntf_…`) | `key` | the inbox, one row per fact and person, with its `organization_id` and `actor_user_id` (both nullable) |
| `notification_delivery` | `notification_delivery_id` (`ntd_…`) | `key` | one row per e-mail, WhatsApp message or push |
| `notification_preference` | `notification_preference_id` (`ntp_…`) | `user_id, organization_id, audience, category, channel`, NULLS NOT DISTINCT (`notification_preference_scope_key`) | what a person turned off, or on again, for the topics of one app (`audience`; null, those of every app) — their own (`organization_id` null) or for one organization |
| `notification_push_device` | `notification_push_device_id` (`npd_…`) | `platform, token` | the devices people registered, with the app (`audience`) each one was registered from |

- **Ownership.** The project owns the tables: its migrations create them, and the lib ships none.
- **Names.** Every unique key and index is named explicitly, and every name (the primary keys' `<table>_pkey` included) fits PostgreSQL's 63 characters, so a migration and the database agree on it.
- **Columns.** `user_id`, `organization_id`, `workspace_id` and `actor_user_id` are text with no foreign key. `is_test` comes from the schema builder. Instants end in `_at` (`lease_expires_at`).
- **PostgreSQL 15 or later**: the preferences' unique key is `NULLS NOT DISTINCT`, so the person's own choice (organization null), and one for the topics of every app (audience null), is one row and its upsert finds it.
- **`NotificationsPostgresqlModule.register()`** binds each store to its token, and the alert query runner (`NOTIFICATION_ALERT_QUERY_RUNNER`, on `DatabaseService.raw` of `@turystack/nestjs-database`). `notificationPostgresqlProviders()` gives the same providers to spread into a module.
- **Inbox `record`** is one `INSERT … ON CONFLICT (key) DO UPDATE` that changes nothing. A redelivered fact gets back the row already there.
- **Delivery `claim`** inserts the row on the first claim, in the same way. Taking over a `failed` delivery, or one whose lease ran out, is one conditional `UPDATE … WHERE key, status, attempts` as read, so of two workers only one gets `claimed`. `markFailed` takes the `attempts` of the claim that failed and writes only over it: a worker that outlived its lease never undoes the `sent` of the one that took over.
- **Preferences `save`** is one `upsertMany`, all or nothing, its rows in one order whatever the call's: two saves of the same switches at once wait for each other instead of deadlocking.
- **Coming from a table without `audience`**: add the column, nullable, and rebuild the unique key with it. A row left with `audience` null silences only the topics of every app, so a choice made for an app's own topics is on again until the person repeats it.
- **Devices.** Registering a token again moves it to that person and makes it active again. A revoked or invalidated device stays.
- **Tests.** The unit tests interpret each store's `where` over plain rows. `postgresql.stores.e2e.test.ts` (`pnpm test:e2e`, a real Postgres at `TEST_DATABASE_URL`, skipped when none answers) proves the concurrent `record` and `claim`, the inbox's filters and search, the preferences' NULLS NOT DISTINCT key and the scope of a switch (app, organization, simultaneous changes); `postgresql.alert-source.e2e.test.ts` runs a sample alert source.

## Routes (`/contract`, `/routes`)

The inbox, the preferences, the push devices and the alerts have routes the project publishes per audience, with its own permissions. The contract and the controllers come from one plan, so they cannot disagree.

```ts
// contract.ts
import { notificationRoutes, type NotificationRoutesOptions } from '@turystack/nestjs-notifications/contract'

// One key per route, chosen by the project; a route left out is not served.
const audiences: NotificationRoutesOptions<PermissionKey>['audiences'] = {
  customer: {
    organization: 'query',
    permissions: {
      listNotifications: 'customer:notification.read',
      countNotifications: 'customer:notification.read',
      markNotificationRead: 'customer:notification.update',
      // …
    },
  },
  console: {
    organization: 'session',
    permissions: {
      listNotifications: 'console:notification.read',
      listNotificationAlerts: 'console:alert.read',
      // …
    },
  },
}

defineContract({ routes: [...notificationRoutes({ audiences }), …] })

// the API
import { NotificationRoutesModule } from '@turystack/nestjs-notifications/routes'

NotificationRoutesModule.register({ audiences })
```

| Route | Operation | Answers |
|---|---|---|
| `GET notifications` (`?page&limit&unread_only&include_dismissed` and the [filters](#filters), `&organization_id` with `organization: 'query'`) | `listNotifications` | a page `{ data, meta }`, newest first |
| `GET notifications/counts` (the [filters](#filters), `&organization_id` with `organization: 'query'`) | `countNotifications` | `{ total, unread }` |
| `POST notifications/{notification_id}:mark-read` · `:mark-unread` · `:dismiss` · `:unarchive` | `markNotificationRead` · `markNotificationUnread` · `dismissNotification` · `unarchiveNotification` | the notification (a dismissed one stays; `:unarchive` clears its `dismissed_at`, and repeated changes nothing) |
| `POST notifications:mark-all-read` (`?organization_id` with `organization: 'query'`) | `markAllNotificationsRead` | `{ total, unread }` |
| `GET notification-preferences` | `listNotificationPreferences` | `{ preferences, always }`: every switch, and the mandatory topics as `{ topic, category, channels }` |
| `PATCH notification-preferences` | `updateNotificationPreferences` | `{ preferences, always }`, every switch after the change |
| `POST notification-push-devices` (201) | `registerNotificationPushDevice` | the device, never its token |
| `POST notification-push-devices/{push_device_id}:revoke` | `revokeNotificationPushDevice` | the device |
| `GET notification-alerts` (`?page&limit`) | `listNotificationAlerts` | a page `{ data, meta }` of alerts, critical first — see [Alerts](#alerts) |

- **Options per audience:**
  - `permissions` (required) maps each route served, by its operation id (the table's second column), to the `subject:action` key a person must hold for it. The project decides every key; the library groups none. A route left out is not served. An unknown operation id, a key that is no `subject:action`, or an empty map fails the boot and the contract. The generic parameter narrows the keys to the project's union: `NotificationRoutesOptions<PermissionKey>`, `NotificationRoutePermissions<PermissionKey>`.
  - `topicAudience` is whose notifications and switches the audience shows. The default is the audience's own name; `null` means every topic.
  - `version` is the URI version.
  - `organization` is where the organization comes from:
    - `'session'` — the session's (`AccessProfile.organization_id` of `@turystack/nestjs-access`). A session without one is refused (the access options' `organizationRequiredError`, else 403). The inbox lists, counts and marks that organization's rows and those of none; another organization's row answers 404. The switches are that organization's, overriding the person's own. The alerts are computed for it. A console's, a management app's.
    - `'query'` — an optional `?organization_id=` on the list, the counts and mark-all-read: a member, who reads several organizations' notifications, may filter by one (that organization's rows and those of none). The switches and the alerts are the person's own.
    - Unset — no organization: every row of the person, their own switches and alerts.
- **Closed lists.** `topics` and `alertSources`, beside `audiences`, take what `forRoot` takes, and each audience's document then names its own as enums: `NotificationTopic` (`topic` of a notification and of `always`), `NotificationCategory` (`category` of a notification, a switch, `always` and the `PATCH` body) and `NotificationAlertId` (an alert's `id`). They are the topics of the `topicAudience` and those of every app — realtime-only ones left out, since no response names them — and the alerts of the audience. The API answers ids, never text: the app translates them, and its types say which. Give the same constants to `notificationRoutes`, `NotificationRoutesModule` and `NotificationsModule`. Left out, or empty for an audience, the fields stay open strings.
  - **A topic that left the list** keeps its rows, but out of the inbox: they are not listed, counted, nor changed (404), instead of failing the response. It comes back with the topic.
  - **A topic that changed category** answers its old rows under the category of today.
  - A category outside the enum in the `category` filter is a 400 too. With `topics`, the filter reads the category of today, like the answer.
  - A category outside the enum in the `PATCH` body is a 400 `validation.invalid_payload`, before the catalog's own check.
- **Checks.** The person is always the session's. Another person's row, or a notification of another app, answers 404 (`notifications.notification_not_found`, `notifications.push_device_not_found`).
- **Preference errors.** A pair that is no switch of the audience's catalog — no topic of the app offers it, or only a mandatory one (listed in `always`) — answers 400 `notifications.preference_invalid`.
- **Signed out, no push.** A device keeps the session it was registered in (`session_id` of the access token). When a session ends — sign-out, password change, revoked elsewhere — call `NotificationPushDeviceService.revokeBySession({ session_id, user_id })`: its devices stop receiving. A phone that signed in again since then is already in the new session, so it is left alone.
- **Services.** The handlers call `NotificationInboxService`, `NotificationPreferenceService`, `NotificationPushDeviceService` and `NotificationAlertService`, which are global next to `NotificationService` and usable from the app's own routes.

### One declaration: `defineNotifications`

`defineNotifications` writes the options above from what the project decides: the domains that notify and what each app serves. The keys follow from the app's namespace, so none is written by hand, and one missing in `permissions` does not compile.

```ts
export const notifications = defineNotifications({
  audiences: {
    backoffice: ['inbox'],
    console: { organization: 'session', serves: ['inbox', 'preferences', 'alerts'] },
    management: { like: 'console', push: true },
    member: { namespace: 'customer', organization: 'query', serves: ['inbox', 'push'] },
  },
  domains: [iamNotifications, billingNotifications], // { topics, alertSources }
  permissions: PERMISSION_KEYS,
})
```

| `serves` | Keys, after `<namespace>:` |
|---|---|
| `inbox` | `notification.read`, `notification.update` |
| `preferences` | `notification_preference.read`, `notification_preference.update` |
| `alerts` | `notification_alert.read` |
| `push` | `notification_push_device.register`, `notification_push_device.revoke` |

- `namespace` defaults to the audience's own name; `topicAudience` too. `like` takes the keys, the topics and the organization of another audience.
- The result goes to `notificationRoutes`, `NotificationRoutesModule.register` and, by its `topics` and `alertSources`, to `forRoot`.
- The workers serve no route: `joinNotificationDomains(domains)` gives them the same `topics` and `alertSources`.
- `notifications.inboxOf('management')` is the `{ audience, topics }` the app's inbox shows, for a count made outside the routes.
- `example` is what an audience's reads show in the Design (`{ notification, alert }`); a payload its topic refuses fails the boot. The preferences show every category on their own.

### What the document says beyond the routes: `notificationDocument`

```ts
defineContract({
  document: notificationDocument(notifications, {
    audiences: ['member'],
    realtime: {
      channels: { conversation: CONVERSATION },
      events: [{ channel: CONVERSATION, schema: messageCreated }],
    },
  }),
  routes: notificationRoutes(notifications),
  title: 'Acme',
})
```

- `x-notices` lists, per topic and per alert the app shows, the keys it carries and the ones never missing. `payload` and `variables` stay open objects, so an older app still reads a new topic.
- `x-realtime` lists each event the app hears, its channel and its keys, beside one `RealtimeEvent` model that reads them all. `notification.created` is there already.
- `audiences` defaults to every one. `defineContract`'s `document` takes a function, so a project composes it with its own.

### Filters

The list and the counts take the same filters, and the counts' `total` and `unread` are then those of the rows that match. Every filter narrows the scope — person, audience, organization, topics — and adds to the others and to `unread_only`; none widens it. `mark-all-read` takes none: it reads the whole scope.

| Parameter | Schema (`@turystack/query-dsl`) | Keeps |
|---|---|---|
| `archived_only=true` | `BooleanSchema` | only the dismissed rows; wins over `include_dismissed` |
| `category=billing,shipping` · `!chat` | `ListSchema` of the audience's categories; any category without `topics` | the rows of those categories, or all but those |
| `created_at=>=2026-01-01;<=2026-01-31` · `>=now-30d` | `DateRangeSchema` | the rows sent in the range; a calendar day is the UTC one, so send instants with an offset for another zone |
| `search=ana` · `ana*` · `=ana` | `SearchSchema` (field `text`) | the rows whose payload holds the text |

- **What `search` reads.** Each text among the payload's values, at any depth, on its own: `ana*` is a value that starts with it, `=ana` a value equal to it. Case and accents are ignored, as in every `searchCondition` of `@turystack/nestjs-database`; `%` and `_` are text.
- **What it does not read.** Keys, numbers, booleans, and a value that is a whole prefixed id (`<prefix>_` and 24 characters). A text of the payload that is no name — a date, a path, an id of another shape — is searched like any other. Neither is the sentence the app shows: it is translated on the client.
- **Cost.** No index serves it: PostgreSQL reads the payloads of that person's rows, found by the `user_id` index.
- **From the app's own routes**, `NotificationInboxService.list` and `.counts` take the same filters: `category` and `search` as the schemas parse them, `created_at` as `resolveDateRange(range, { now, timeZone })` answers it. There, `category` is the one the row was recorded with.

### The badges of several organizations

A person who belongs to several organizations sees a badge on each. `countsMany` answers them all in one statement, so never call `counts` once per organization:

```ts
const badges = await this.notificationInboxService.countsMany({
  audience: 'console',
  organization_ids: organizations.map((organization) => organization.organization_id),
  user_id: profile.user_id,
})
// [{ organization_id: 'org_1', total: 5, unread: 2 }, { organization_id: 'org_2', total: 0, unread: 0 }]
```

- Each badge is the one `counts` answers for that organization: same audience, topics and [filters](#filters).
- One per organization asked for, in that order, zero for the one with no notification. An id asked twice comes once; no id, no statement.
- As in `counts`, the rows of no organization (a sign-in, a password change) count in every organization. Do not add the badges up.
- The ids are the caller's: pass only the organizations the person belongs to.

## Alerts

An alert is what is open for someone to do **right now** — an invoice past due, a document about to expire. It is **always calculated, never stored**: no table, no row, no "opened"/"resolved" event, no cache. Paying the invoice makes the next read stop answering it. A fact that happened once is a topic; a condition that holds while it lasts is an alert.

```ts
// domains/billing/src/notifications/alerts/invoice-past-due.alert.ts — the kind
export const invoicePastDueAlert = defineNotificationAlert({
  id: 'billing.invoice_past_due',
  category: 'billing',
  audiences: ['console', 'management'],               // or audience: 'console'
  level: 'warning',                                   // default; a row's `level` column wins
  permission: 'console:invoice.read',                 // optional, checked per person
  variables: z.object({ invoice_number: z.string(), amount: z.number() }),
  action: { kind: 'open', to: (alert) => `/billing/invoices/${alert.subject_id}` },
})

// the person's side of the same id: other variables, so another definition
export const invoicePastDueCustomerAlert = defineNotificationAlert({
  id: 'billing.invoice_past_due',
  category: 'billing',
  audience: 'customer',
  level: 'warning',
  variables: z.object({ organization_name: z.string() }),
})

// domains/billing/src/notifications/billing.alerts.ts — the domain's one statement
export const billingAlertSource = defineNotificationAlertSource({
  alerts: [invoicePastDueAlert, invoicePastDueCustomerAlert, paymentMethodExpiringAlert],
  query: (scope) => sql`
    select 'billing.invoice_past_due' as alert_id, invoice_id as subject_id, due_at as since,
           case when due_at < now() - interval '7 days' then 'critical' end as level,
           jsonb_build_object('invoice_number', number, 'amount', amount_due) as variables
      from invoice
     where organization_id = ${scope.organization_id} and status = 'open' and due_at < now()
       and ${scope.audience}::text in ('console', 'management')
    union all
    select 'billing.payment_method_expiring', payment_method_id, null, null,
           jsonb_build_object('last4', last4)
      from payment_method
     where organization_id = ${scope.organization_id} and expires_at < now() + interval '30 days'
  `,
})

// apps/api/src/app.module.ts
NotificationsModule.forRoot((config) => ({ topics: [...], alertSources: [billingAlertSource, shippingAlertSource], … }))
```

- **The kind** (`defineNotificationAlert`) holds no query: `id` (`domain.name`, the rows' `alert_id`), `category`, the apps that show it — `audience: 'console'` or `audiences: ['console', 'management']`, the same id answered to each —, an optional default `level`, the `variables` schema (zod), an optional `permission` (`subject:action`) and an optional `action` (`{ kind, to(alert) }`, the app's vocabulary).
- **An id is unique per app.** The team's and the person's sides of one condition usually carry different variables: two definitions of one id (`audiences: ['console', 'management']` and `audience: 'customer'`), in one source or two. A row is read against the definition that serves its `alert_id` to the app asking; boot fails only when two definitions serve one id to the same app.
- **The level** is the row's when its `level` column is not null (`'critical'`, `'warning'` or `'info'`, nothing else), else the definition's default: one kind escalates as its condition worsens, instead of one kind per level. Without a default, every row must carry its level.
- **The source** (`defineNotificationAlertSource`) is the domain's **one** SQL statement for all its alerts, built with drizzle's `sql` tagged template — the scope's values are bound parameters, never concatenated. Its rows have the columns `alert_id` (text, one of the source's alerts), `subject_id` (text), `since` (`timestamptz` or null) and `variables` (`jsonb`), plus `level` (text or null) when the level depends on the row. An alert served to several apps runs the statement once per app, `scope.audience` naming which one asks: filter by it when an app sees fewer rows. The kinds are usually `union all`ed; joins with other domains' tables are fine. The database filters no hand-written statement: one that crosses organizations leaves the tests' rows out itself, ``and (not is_test or ${isInTestContext()})`` (`isInTestContext` of `nestjs-database`). Each source deserves a test on a real database.
- **The scope** is `{ audience, organization_id, user_id, workspace_id }`: the session's person, and the organization (`organization: 'session'`, else `null`) and workspace (`AccessProfile.workspace_id`, else `null`) it acts in.
- **`NotificationAlertService.list({ user_id, organization_id, workspace_id?, audience, can? })`** runs, with one `Promise.all`, the statement of every source that has an alert of the audience the reader may see, on the project's PostgreSQL (`NOTIFICATION_ALERT_QUERY_RUNNER`, bound by `NotificationsPostgresqlModule`). Each row: its `alert_id` must name an alert of that source (a row of an id the source serves only to other apps is skipped), `since` must be an instant or null, `level` must be in the closed set or null with a default, `variables` must pass the schema of the definition serving that id to the app. Then the audience and the permission (`can`, the route's `AccessService.canPerformAction`) filter, and the items come critical → warning → info, the oldest `since` first (null last). Each item is `{ alert_id: '<id>:<subject_id>', id, category, level, since, variables, action }`, `action` `{ kind, to }` or null.
- **Nothing is swallowed.** A failing statement fails the whole list with its error; a row naming an unknown alert or failing its checks fails it with `notifications.alert_invalid` (500, `alert`, `reason` on the instance). No cache, no timeout.
- **The route** `GET notification-alerts` answers the page shape `{ data, meta }` like every list; the alerts are computed whole, then paged.
- **Boot fails** on two sources with one id, two alerts serving one id to the same app, an alert in two sources, a source with no alert, and alert sources without a query runner.
- **PostgreSQL only.** The architecture document lists the alerts (`alerts` section: `{ id, level, audiences, category }`, one per definition; `level` is the default or null).

## Environment: `notificationsEnvironmentSchema`

The lib's slice of the config schema. Spread its `shape` into the project's `defineConfigSchema`. Every key is optional, and without one each channel stays local.

| Key | Value |
|---|---|
| `EMAIL_FROM` | the sender; unset keeps e-mails in memory |
| `WHATSAPP_DELIVERY`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `KAPSO_API_KEY` | the WhatsApp channel |
| `PUSH_DELIVERY` | `local` (default) or `live` |
| `APNS_KEY_ID`, `APNS_TEAM_ID` | Apple's 10-character ids |
| `APNS_PRIVATE_KEY` | the `.p8` key's PEM; `\n` escapes accepted |
| `APNS_BUNDLE_IDS` | each app's bundle id by audience, comma-separated (`member=com.acme.member,management=com.acme.management`) |
| `APNS_ENVIRONMENT` | `production` (default) or `sandbox` |
| `FCM_SERVICE_ACCOUNT` | the service account key's JSON |
| `REALTIME_EVENTS_ENDPOINT` | the Event API's HTTP endpoint, `http://` or `https://`, ending in `/event` |
| `REALTIME_EVENTS_NAMESPACES` | its namespaces, comma-separated (`user,chat`) |
| `REALTIME_EVENTS_REGION` | the signing region; unset, read from the endpoint's AWS host. Any other host (the emulator) needs it |

`pushOptionsOf(values)` and `realtimeOptionsOf(values)` turn the parsed values into the `push` and `realtime` options. APNs is set only when its four keys are.

## E-mail and WhatsApp templates

### E-mail: `defineEmail`

```tsx
// domains/iam/src/notifications/emails/invite.email.tsx
import {
  defineEmail,
  EmailButton,
  EmailHeading,
  EmailStrong,
  EmailText,
} from '@turystack/nestjs-notifications/email'

type InviteProperties = { org_name: string; url: string }

export const inviteEmail = defineEmail<InviteProperties>({
  id: 'iam.invite',
  subject: (t, properties) => t('iam.emails.invite.subject', { orgName: properties.org_name }),
  preview: (t, properties) => t('iam.emails.invite.preview', { orgName: properties.org_name }),
  render: (t, properties) => (
    <>
      <EmailHeading>{t('iam.emails.invite.title')}</EmailHeading>
      <EmailText>
        {t.rich('iam.emails.invite.body', {
          orgName: properties.org_name,
          strong: (chunks) => <EmailStrong>{chunks}</EmailStrong>,
        })}
      </EmailText>
      <EmailButton href={properties.url}>{t('iam.emails.invite.cta')}</EmailButton>
    </>
  ),
})
```

- `id` is lowercase and dot-separated, domain first (`iam.invite`, `billing.invoice_paid`); anything else throws at import. It is the template's identity on the wire — renaming it orphans messages already queued. Ids are unique **per channel**: an e-mail and a WhatsApp template may share `iam.code`, the request names its channel.
- `properties` is typed by the generic, or inferred from an optional Zod schema that validates it on `send` (against the topic's parsed payload) and again in the worker. The properties are the topic's payload, so their keys are snake_case like every key on the wire (`paid_at`).
- `render` is the body only: with `email.layout` set (see [The layout](#the-layout)) the module wraps it in the card, the logo, the signature and — off `prd` — the test banner. `preview` (optional) is the line an inbox shows after the subject.
- `subject`, `preview` and `render` receive `(t, properties, { locale })`; `locale` is the **resolved** one, for `Intl` dates and numbers. `t` formats ICU messages itself.
- The plain-text part is derived from the HTML (`toPlainText`). An empty subject fails the render.
- The body is built from the lib's blocks — `EmailHeading`, `EmailText` (`tone="muted"`), `EmailStrong` (bold inside a paragraph, through `t.rich`), `EmailButton` (the call to action), `EmailCode` (a one-time code). They are styled with Tailwind classes the layout's `<Tailwind>` resolves into inline styles in the brand's colours, so a template holds no colour and no CSS. Anything else comes from `react-email`, the lib's peer.

### WhatsApp: `defineWhatsApp` and `defineWhatsAppAuthentication`

A WhatsApp template message is approved in WhatsApp Manager first — its category, its text in each language, its buttons. The project declares its name, the languages it was approved in and the values of its variables. The name and the languages are usually set **per environment** — each WhatsApp Business Account approves its own — so the definition names the variables that hold them:

```ts
// domains/iam/src/notifications/whatsapp/code.whatsapp.ts
import { defineWhatsAppAuthentication } from '@turystack/nestjs-notifications/whatsapp'
import { z } from 'zod'

export const codeWhatsApp = defineWhatsAppAuthentication({
  id: 'iam.code',
  env: {
    name: 'WHATSAPP_OTP_TEMPLATE_NAME',            // acme_otp
    languages: 'WHATSAPP_OTP_TEMPLATE_LANGUAGES',  // pt_BR,en_US,es,fr,de
  },
  properties: z.object({ code: z.string() }),
  code: (properties) => properties.code,
})
```

Written in code instead, `name: 'sign_in_code'` and `languages: ['pt_BR', 'en_US']` — both still accepted.

- `defineWhatsAppAuthentication` is Meta's **authentication** category with its **copy-code button**: the one-time password goes into the body's variable and into the button (`type: 'button'`, `sub_type: 'url'`, `index: '0'`) — the Cloud API requires it in both. A code above 15 characters (`WHATSAPP_CODE_MAX_LENGTH`) fails the render.
- `delivery` (`WhatsAppDeliveryPolicy`) — how the Cloud API transport retries the template's messages and one attempt's budget: `{ retry: 'safe' | 'unsafe', attempts, timeoutMilliseconds }`. Unset, `'safe'` and the transport's 10 s; an authentication template defaults to 5 s. See [WhatsApp delivery](#whatsapp-delivery).
- `defineWhatsApp({ id, name, components })` is any other template: `components(properties, { language, locale })` returns the values, by component — `{ type: 'body', parameters: [{ type: 'text', text }] }`, `{ type: 'header', … }`, `{ type: 'button', sub_type: 'url' | 'quick_reply' | 'copy_code', index: '0', parameters }`. A parameter without a value fails the render (`empty_parameter`).
- **Name and languages, resolved once at boot**, first found wins: `whatsapp.templates[id]` of `forRoot`; the variables `env` names, read through `ConfigService` (declare them in the app's config schema); the `name` and `languages` written in the definition. With `WHATSAPP_DELIVERY=meta`, a template left without a name, or whose `env.languages` variable is empty, **fails the boot naming the variable**; with `local`, the id stands in for the name. A name out of WhatsApp Manager's format or a code out of Meta's (`WHATSAPP_LANGUAGE_PATTERN`: `pt_BR`, `en_US`, `es`) fails the boot naming where it came from.
- `languages` — Meta's codes the template was approved in, the **first is the fallback**. The person's locale picks one by language and region (`pickWhatsAppLanguage`): the exact `language_REGION` (`pt-br` → `pt_BR`), then the bare language (`es-ar` → `es`), then the first code of that language (`en` → `en_US`); a locale none serves gets the first. The caller's own locale is matched — never folded first by the app's UI locales, so a template approved in `fr` and `de` serves them even where the UI speaks three languages.
- `language` maps the resolved locale to Meta's language code when no `languages` is set; unset, `toWhatsAppLanguage`: `pt-br` → `pt_BR`, `en` → `en`. The template must be approved in that language, or Meta refuses it (`132001`). With `i18n` set the locale is resolved by `I18nService` first; WhatsApp needs no translations of its own — the text is Meta's. `language` and `languages` together fail the import.
- `to` is the recipient's international number: `'+55 (11) 98765-4321'` and `'5511987654321'` are the same — spaces, dashes, dots and parentheses are dropped, and what is left must be 8 to 15 digits with the country code (`toWhatsAppNumber`). An empty one is `notifications.recipient_required`, anything else `notifications.recipient_invalid`, both refused by `send` for a contact, and skipped (logged `notification skipped`) for a person whose stored number is no number.
- `id`, `name` (lowercase letters, digits and `_`), `languages` (Meta's codes, none repeated), `env` (upper snake case names) and `components` are checked at import.


### Typing `t`

`t` is use-intl's, from `I18nService.get(locale)`, typed by the messages the app registers once for `@turystack/nestjs-i18n`:

```ts
// src/i18n/nestjs-i18n.d.ts
import type { Messages } from '@/i18n/index.js'

declare module '@turystack/nestjs-i18n' {
  interface I18nRegistry {
    messages: Messages
  }
}
```

With it, a key that does not exist or a missing or misnamed param fails the build. The lib renders e-mail with the strict `t` (`i18n.get(locale, { strict: true })`): a missing key or a param that fails to format throws `i18n.message_failed`, so the render fails with `notifications.render_failed` (cause `I18nMessageFailedError`) — retried, then the DLQ — and a raw key never reaches an inbox.

## The layout

Every e-mail of a project wears the same page: a light background, a centred white card with rounded corners holding the brand's logo, the template's body, a divider and the footer — "<Brand> team" and "This is an automatic message, do not reply." — and, on every stage but `prd`, a full-width yellow banner across the top: "Test environment (DEV): this e-mail is not a real communication from <Brand>."

```ts
import { emailBrand } from '@acme/brand'

NotificationsModule.forRoot((config) => ({
  email: {
    layout: {
      brand: emailBrand(config.get('AUTH_APP_URL')),
      stage: config.get('STAGE'),
    },
  },
  // …
}))
```

- `brand` is `{ name, logo: { url, width, height }, colors }` and comes from the project's brand package. `colors` are hex: e-mail clients read neither `oklch()` nor custom properties.
- `logo.url` is the wordmark as a **PNG at an absolute public URL**: Gmail and Outlook render no SVG and no `data:` image.
- `stage` is `config.get('STAGE')`: `prd` (`PRODUCTION_STAGE`) drops the banner; any other stage shows it with the stage in upper case.
- The boot fails on a colour that is not hex, a logo URL that is not absolute `http(s)`, or a blank name.
- The layout's words are the app's, translated with the message's strict `t`: `email.layout.environment` (`{stage}`, `{brand}`), `email.layout.signature` (`{brand}`) and `email.layout.automatic` — `EMAIL_LAYOUT_KEYS`.
- Unset, templates render bare. `EmailLayout` renders on its own (with `translateLayout(t, layout)`) to preview a body.


### The authorizer over `nestjs-access`: `createRealtimeAuthorizerHandler`

An app that signs in with `AccessModule` writes only who may enter each room:

```ts
export const handler = createRealtimeAuthorizerHandler({
  module: RealtimeAuthorizerModule,          // imports AccessModule and provides the rooms' authorizers
  rooms: { 'chat/conversation': ChatRoomAuthorizer }, // answers for /chat/conversation/<id>
})

class ChatRoomAuthorizer implements RealtimeRoomAuthorizer {
  canSubscribe({ id, profile }) { … }        // the room's id and the person's access profile
}
```

- The token is verified by `AccessTokenService` and the profile read by the app's `ACCESS_PROFILE_RESOLVER`. A token without a session is refused.
- A channel no room answers for is refused. The id comes from the client: parse it before the database reads it.
- `module` also takes a function, called on the first invocation, for the environment to be read there. `ttlSeconds` is 60 unless given.
- The app boots once per Lambda instance; a boot that failed is tried again on the next call.

## Setup

One `NotificationsModule.forRoot` per app, with the same topics in the API (which sends) and the workers app (which delivers). Put the call in a module both import:

```ts
import { I18nService } from '@turystack/nestjs-i18n'
import { NotificationsModule } from '@turystack/nestjs-notifications'

export const AcmeNotificationsModule = NotificationsModule.forRoot((config) => ({
  i18n: I18nService,
  recipients: TeamRecipientsAdapter,
  topics: [...shippingTopics, ...chatTopics, ...iamTopics],
  email: {
    from: config.get('EMAIL_FROM'),
    replyTo: 'support@acme.com',
    transport: { ses: { configurationSetName: config.get('SES_CONFIGURATION_SET') } },
  },
  whatsapp: {
    delivery: config.get('WHATSAPP_DELIVERY'),              // local (default) | kapso | meta
    phoneNumberId: config.get('WHATSAPP_PHONE_NUMBER_ID'),
    accessToken: config.get('WHATSAPP_ACCESS_TOKEN'),       // meta
    kapsoApiKey: config.get('KAPSO_API_KEY'),               // kapso
  },
}))
```

| Option | Type | Required | Description |
|---|---|---|---|
| `topics` | `AnyTopic[]` | Yes | Every topic the app sends; ids unique. Their e-mail and WhatsApp templates are registered with them |
| `alertSources` | `NotificationAlertSource[]` | No | The domains' alert sources — see [Alerts](#alerts). Needs `NotificationsPostgresqlModule` |
| `recipients` | `Type<NotificationRecipientsPort>` | Yes | The app's adapter that turns ids and teams into people; looked up by the worker on first use |
| `email` | `EmailChannelOptions` | No | `from`, `replyTo`, `layout`, `transport` — below |
| `whatsapp` | `WhatsAppChannelOptions` | No | `delivery`, `phoneNumberId`, `accessToken`, `graphApiVersion` — below. Unset: `local` |
| `i18n` | `Type<NotificationI18n>` | No | The translations token — pass `I18nService`. Needed where e-mails and pushes are rendered |
| `printInMemoryMessages` | `boolean` | No | Prints each message kept in memory — an e-mail without `from`, a WhatsApp message on `local` — to stdout. Default `false` |
| `push` | `PushChannelOptions` | No | `delivery` (`PUSH_DELIVERY`), `apns`, `fcm`, `topicAudiences` — see [Push](#push). Unset: `local` |
| `realtime` | `RealtimeChannelOptions` | No | `endpoint`, `namespaces`, `region`, `credentials` — see [Realtime](#realtime). Unset: the local outbox |

| `email` option | Description |
|---|---|
| `from` | Sender of every e-mail: `'Acme <no-reply@acme.com>'`. Unset or blank: nothing is delivered — see [Without a sender address](#without-a-sender-address) |
| `transport` | `{ ses } \| { smtp } \| { custom }`, exactly one. Default `{ ses: {} }` — see [SES retry and timeouts](#ses-retry-and-timeouts) |
| `replyTo` | Default `Reply-To`; a call's `replyTo` replaces it |
| `layout` | `{ brand, stage }` — see [The layout](#the-layout) |

| `whatsapp` option | Description |
|---|---|
| `delivery` | `WHATSAPP_DELIVERY`: `local` (default), `kapso` or `meta` — see [WhatsApp delivery](#whatsapp-delivery) |
| `phoneNumberId` | `WHATSAPP_PHONE_NUMBER_ID` — required with `meta` and `kapso` |
| `accessToken` | `WHATSAPP_ACCESS_TOKEN` — required with `meta` |
| `kapsoApiKey` | `KAPSO_API_KEY` — required with `kapso` |
| `graphApiVersion` | The Graph API version called. Default `WHATSAPP_GRAPH_API_VERSION` (pinned), or `KAPSO_GRAPH_API_VERSION` with `kapso` |
| `fetch` | Replaces the global `fetch` — a test's. Set, the transport calls it once per message and skips the `whatsapp_meta` client |
| `templates` | Each template's name and languages for this environment, by id: `{ 'iam.code': { name: 'acme_otp', languages: 'pt_BR,en_US,es,fr,de' } }` (a list or a comma-separated string). Wins over the variables a definition's `env` names; an id no WhatsApp template has fails the boot |
| `emulator` | With `local`: the local AWS emulator whose SES also files each kept message — see [On the local emulator](#on-the-local-emulator). Unset: `AWS_ENDPOINT_URL` when it names this machine or a docker service; `false`: never |
| `transport` | Replaces the transport `delivery` picks — the testing helper's |

- Options accept a plain object or a `(config) => options` factory receiving `ConfigService` (`@turystack/nestjs-config`); without `ConfigModule` the factory fails the boot.
- The boot fails on: two topics with one id, two templates of one channel with one id, a second `forRoot` in the same app, an e-mail `transport` with an unknown key or with none or several kinds set, a missing `@aws-sdk/client-sesv2` (SES) or `nodemailer` (SMTP) when `from` is set, a `delivery` that is neither `local` nor `meta`, `meta` without its phone number id and token, a `whatsapp.emulator` that is not a local endpoint, a `push.delivery` that is neither `local` nor `live`, `live` without APNs or FCM, an APNs or FCM key it cannot use, a realtime endpoint that is not `http://…/event` or `https://…/event`, a namespace AppSync refuses, an endpoint whose region cannot be read from its host without `REALTIME_EVENTS_REGION` (`realtime.region`).
- **A process that only sends** (a worker of another event, a script) takes `NotificationsSenderModule.forRoot({ topics, realtime? })`: `NotificationService` and `RealtimeService`, with none of the rendering, the stores or the providers in its bundle. The two modules do not share an app; the boot fails.
- `i18n` and `recipients` are looked up on first use, not at boot. The API, which only sends, boots without `I18nModule`.
- `send` uses the app's `PublisherService` — `PublisherModule` in the API, `WorkersModule` in the workers. Without one, it throws `notifications.publisher_missing`.

### SES retry and timeouts

The SES client the transport builds retries with the AWS SDK's own retry, not a second one around it: the SDK knows which SES errors are worth a retry — throttling, transient, 5xx; never a `MessageRejected` — and keeps a retry quota, and a retry stacked on top would multiply the attempts. What it adds is a bound on each attempt: the SDK's own timeouts are `0`, no limit.

| `ses` option | Default (`SES_CLIENT_DEFAULTS`) |
|---|---|
| `maxAttempts` | `3` — the first attempt included |
| `retryMode` | `'standard'`; `'adaptive'` also slows the client while SES throttles it |
| `connectionTimeoutMilliseconds` | `5_000` |
| `requestTimeoutMilliseconds` | `10_000` — past it the attempt fails (`TimeoutError`, `throwOnRequestTimeout`) and is retried |

- A `client` passed in is used as it is: it brings its own retry and timeouts.
- A message that still fails is `notifications.transport_failed` with SES's error name as `cause`, and goes back to the notification queue, whose redelivery and dead-letter queue cover a longer SES outage — no circuit breaker in front of SES.
- Needs `@aws-sdk/client-sesv2` ≥ 3.910: `throwOnRequestTimeout` entered `@smithy/node-http-handler` in 4.4.0, and 3.910.0 is the first client release to require it (`^4.4.1`). Older, a request past `requestTimeout` only logs a warning.
- **`SendEmail` is not idempotent.** SES takes no idempotency key: an attempt the SDK retries after a timeout or a 5xx — or the queue redelivers — may have been sent already, and the person gets the e-mail twice. For a sign-in code that is the same code twice, noise rather than harm.

### Without a sender address

`email.from` picks where e-mails go, so one `forRoot` serves the stage and the developer's machine:

| `email.from` | Transport | Delivered |
|---|---|---|
| Set (`EMAIL_FROM` on a stage) | `email.transport`, SES when unset | Yes |
| Unset or blank | In memory, whatever `transport` names | No — rendered and kept |

- Without `from`, every e-mail is still validated, translated and rendered, then kept in memory (`EmailOutbox`, the most recent 1000). `transport` is checked but never built, so SES needs no credentials locally.
- The first e-mail a process keeps in memory logs one warning, `email not delivered, kept in memory: …` — never the boot, so an API that only sends says nothing.

### WhatsApp delivery

| `WHATSAPP_DELIVERY` | Transport | Meta called |
|---|---|---|
| Unset or `local` | The local inbox (`WhatsAppOutbox`, the most recent 1000) | Never — whatever else is set. A stage that lost `WHATSAPP_DELIVERY=meta` acknowledges every message into memory with one warning: set it explicitly on every stage that sends |
| `meta` | The Cloud API: `POST https://graph.facebook.com/<version>/<WHATSAPP_PHONE_NUMBER_ID>/messages` | Yes |
| `kapso` | [Kapso](https://docs.kapso.ai), which serves the same API: `POST https://api.kapso.ai/meta/whatsapp/<version>/<WHATSAPP_PHONE_NUMBER_ID>/messages` | By Kapso |

- `local` renders each message into what Meta would have received — name, language, components, number — and keeps it, so a developer machine, a test and a stage without a WhatsApp number exercise the whole path. The first message kept logs one warning, `whatsapp not delivered, kept in the local inbox: …`.
- `meta` sends the template message with `Authorization: Bearer <WHATSAPP_ACCESS_TOKEN>`; the id Meta answers (`messages[0].id`, a `wamid.…`) is the `messageId` `send` returns. A refusal is `notifications.transport_failed` with Meta's error code as `cause` (`131026`, `132001`) — never its message, free text that can quote a template parameter such as the sign-in code — and `http_<status>` when the body names none.
- `kapso` sends the same body with `X-API-Key: <KAPSO_API_KEY>`, through its own client, `whatsapp_kapso`; everything below holds for it too. The number id and the template names are those of the WhatsApp account connected to Kapso, so moving to `meta` changes them along with `WHATSAPP_DELIVERY`.
- The call goes through `whatsapp_meta`, a `@turystack/nestjs-http` client the module registers with `HttpModule.forFeature` (`WHATSAPP_HTTP_CLIENT`, options `WHATSAPP_HTTP_CLIENT_OPTIONS`): 10 s per attempt, the client's circuit breaker, log line (`http request`, the route `/:version/:phone_number_id/messages`, never the token) and metric — and **no retry of the client's own**. A 4xx is read, so Meta's code reaches `cause`; a 5xx is `http_<status>`; a timeout, an open circuit or an unreachable host is the client's code (`http.timeout`, `http.circuit_open`, `http.unreachable`). An app's `HttpModule.forRoot({ defaults })` reaches this client too.
- **Meta takes no idempotency key and deduplicates nothing.** `biz_opaque_callback_data` only comes back on a status webhook — it does not stop a second send. A retry after Meta took the message sends it twice, so the transport retries by the template's `delivery` (`WhatsAppDeliveryPolicy`):

| `delivery.retry` | Retried in the call (up to `delivery.attempts`, default 3; 500 ms doubled, with jitter, at least the `Retry-After`) | Fails at once, for the queue's redelivery to decide |
|---|---|---|
| `'safe'` (default) | Only what Meta never took: a connection that never opened (`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`, `EHOSTUNREACH`, `ENETUNREACH`, `UND_ERR_CONNECT_TIMEOUT`), a `408`, a `429`, or a rate-limit code (`4`, `80007`, `130429`, `131056` — Meta's [error codes](https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes)) | A timeout, a 5xx, a reset connection — Meta may have taken the message |
| `'unsafe'` | The same, plus a timeout, a 5xx and a reset connection | — |

- A `Retry-After` past 5 s is not waited in the call: the failure goes back to the queue.
- `delivery.timeoutMilliseconds` sets one attempt's budget per template. `defineWhatsAppAuthentication` defaults it to 5 s (`WHATSAPP_AUTHENTICATION_TIMEOUT_MILLISECONDS`): a sign-in code that arrives late is worth little. A sign-in code may also take `retry: 'unsafe'`: its duplicate is the same code, noise rather than harm. Any other template (a payment confirmed, a booking made) keeps `'safe'`, where a duplicate would confuse the customer.
- The queue's redelivery runs the whole send again and takes the same risk on a message Meta already took; `maxReceive` bounds it.
- The Graph API version is pinned (`WHATSAPP_GRAPH_API_VERSION`), so a Meta release never changes what is sent; `graphApiVersion` moves it.

#### On the local emulator

A worker with `local` delivery keeps each message in its own memory, where
no other process reads it. On the local AWS emulator (Floci, LocalStack) the
local inbox also files each message on the emulator's SES — the mailbox the
e-mail worker delivers to — so a WhatsApp message is read where every e-mail
of the machine is (`GET /_aws/ses`, the emulator's console), and the test
inbox of `@turystack/nestjs-testing` answers a run's WhatsApp code exactly as
it answers its e-mail.

- **Where:** `whatsapp.emulator`, or — unset — `AWS_ENDPOINT_URL` when it
  names this machine or a docker service (one label): the variable the
  e-mail channel's SES client already sends through. An AWS endpoint, or no
  variable, files nothing; an explicit endpoint that is not local fails the
  boot. A `transport` passed in and `meta` delivery never file.
- **What:** one message per kept WhatsApp, to `<digits>@whatsapp.invalid`
  (`.invalid` never resolves), from `local-inbox@whatsapp.invalid`, subject
  `WhatsApp <name> (<language>)`, header `X-Turystack-WhatsApp: memory-<n>`,
  and as its text body the message exactly as the local inbox kept it —
  `template`, `name`, `language`, `locale`, `components`, `to`, `metadata`,
  `messageId` — in JSON (`toEmulatorMailboxInput`).
- **How:** through `@aws-sdk/client-sesv2` with the emulator's `test` keys
  — never the machine's credential chain. The emulator's SES sends only from
  a verified identity, as SES does: the first message verifies the sender
  there (an address identity verifies at once on an emulator), never at boot.
- **When it fails** (the emulator down), the send fails with
  `notifications.transport_failed`, and the queue retries it — as an e-mail the
  emulator's SES refused.

#### Printing what was kept

With `printInMemoryMessages: true`, each message kept in memory is also written to stdout as one block — what the use-case passed, never the rendered message — so a developer reads a sign-in code or a link in the terminal:

```
┌ whatsapp kept in memory · iam.code · pt-BR · memory-3
│ To: +5511987654321
│ code: 482913
└
```

- It writes to stdout, not through the logger: the logger folds the block into one JSON line.
- Recipient and properties reach the output, so turn it on only where the process runs on the developer's machine (`isLiveEnvironment()` of `@turystack/nestjs-events/workers`). Never tie it to the missing sender: a stage that lost `EMAIL_FROM` keeps messages in memory too.

## Reading what was kept: `EmailOutbox` and `WhatsAppOutbox`

Both are global, next to `NotificationService`; import them from `/email` and `/whatsapp`.

```ts
class EmailOutbox {
  readonly isInMemory: boolean                    // false on SES, SMTP, another custom transport
  messages(): CapturedEmail[]                     // a copy, oldest first
  messagesTo(address: string): CapturedEmail[]    // in to, cc or bcc; mailbox trimmed and lowercased
  subscribe(listener: (message: CapturedEmail) => void | Promise<void>): () => void
  clear(): void
}

class WhatsAppOutbox {
  readonly isInMemory: boolean                    // false with WHATSAPP_DELIVERY=meta
  messages(): CapturedWhatsApp[]
  messagesTo(number: string): CapturedWhatsApp[]  // compared by digits
  subscribe(listener: (message: CapturedWhatsApp) => void | Promise<void>): () => void
  clear(): void
}

type CapturedWhatsApp = {
  template: string; name: string; language: string; locale: string
  to: string                                      // digits
  components: WhatsAppComponent[]
  metadata: Record<string, string>                // the WHATSAPP_METADATA contributor's
  messageId: string                               // 'memory-1'…
}
```

- A subscriber is awaited before the send resolves: one that throws fails the send with `notifications.transport_failed`, so a store that cannot keep the message is not silent.
- The test audience of `@turystack/nestjs-testing` subscribes to both: the run's mailbox answers each channel (`GET /test/runs/{run_id}/messages?to=`, an address or a number).

## What the caller's context adds: `EMAIL_HEADERS` and `WHATSAPP_METADATA`

A provider of `EMAIL_HEADERS` in any module of the app adds headers to every e-mail the lib builds; a provider of `WHATSAPP_METADATA` adds string values to every WhatsApp message. They let another lib mark messages — a test run's id — without this lib depending on it, and without the caller knowing:

```ts
import { EMAIL_HEADERS } from '@turystack/nestjs-notifications/email'
import { WHATSAPP_METADATA } from '@turystack/nestjs-notifications/whatsapp'

@Module({
  providers: [
    { provide: EMAIL_HEADERS, useValue: (email) => ({ 'x-request-id': currentRequestId() }) },
    { provide: WHATSAPP_METADATA, useValue: (message) => ({ request_id: currentRequestId() }) },
  ],
})
export class RequestMarksModule {}
```

- Each is called twice. Synchronously inside `notificationService.send`, after the call is validated, in the caller's async context (`nestjs-context`) — it can read the request's run; the people are not resolved yet, so `to` holds the contacts' addresses (and `locale` the first contact's). What it adds travels on `NotificationRequested` (`email_headers`, `whatsapp_metadata`). Then in the worker, once per message, with the real recipient; on a shared name, what was gathered on `send` wins.
- E-mail headers are checked like a call's `headers` (printable ASCII, no colon in a name, ≤ 996 characters with the value); a call's header wins on a shared name. WhatsApp metadata is strings only, kept on the captured message and **never sent to Meta**.
- The module looks the tokens up across the app on the first call — the provider's module needs no `@Global()` nor an export. Both are `Symbol.for('@turystack/nestjs-notifications/…')`, the same in every installed copy of the lib.

## Transports (e-mail)

```ts
email: { transport: { ses: { region: 'us-east-1', configurationSetName: config.get('SES_CONFIGURATION_SET') } } }
email: { transport: { smtp: { host: 'localhost', port: 1025 } } }          // Mailpit
email: { transport: { custom: myTransport } }                               // implements EmailTransport
```

SES sends `SendEmail` (v2) with simple content: subject, HTML and text, all UTF-8. The sender identity must be verified in SES. SMTP sends a multipart message through `nodemailer.createTransport`, and gives up on a silent server after 10 s to connect and 20 s without an answer (`connectionTimeout`, `greetingTimeout` and `socketTimeout` move it: keep them under the 60 s a delivery is held). On shutdown the module closes a transport it built, never a `custom` one or a `client` passed in.


## Errors

| Code | When |
|---|---|
| `notifications.topic_unknown` | `send` or the worker met a topic `forRoot` did not register |
| `notifications.payload_invalid` | the payload (or a channel template) refused it, or no usable `identifier` / `workspace_id` |
| `notifications.recipients_invalid` | the send's recipients do not fit the topic's form, name nobody, or a contact is malformed; in the worker, a group not the topic's or a resolver that answered no list |
| `notifications.recipients_unavailable` | the worker must resolve people and the `recipients` adapter is not provided |
| `notifications.publisher_missing` | `send` without a publisher in the process |
| `notifications.delivery_busy` | another worker holds the delivery |
| `notifications.template_unknown`, `notifications.locale_required`, `notifications.recipient_required`, `notifications.recipient_invalid`, `notifications.properties_invalid` | a message the channel deliverer refused |
| `notifications.render_failed`, `notifications.i18n_missing` | an e-mail, WhatsApp message or push could not be rendered |
| `notifications.transport_failed` | SES, SMTP, Meta or the push sender refused or could not be reached (HTTP 502) |
| `notifications.realtime_channel_invalid` | a realtime publish named a channel AppSync refuses, or an event without a `type` (HTTP 500) |
| `notifications.notification_not_found`, `notifications.push_device_not_found` | a route named a row the person does not have (HTTP 404) |
| `notifications.preference_invalid` | a preference change names a switch no topic offers, or a locked one (HTTP 400) |
| `notifications.alert_invalid` | an alert source's row names an alert it does not list, or its subject, since, level or variables are not what the alert says (HTTP 500) |

None carries a payload value, a subject or a provider's free text: the message can hold a secret.

## Logs

- `notification queued` (`topic`, `recipients` kind, `organization_id`, `workspace_id`) on `send`.
- `message sent` / `message failed` per e-mail and WhatsApp message (template, locale, recipients in clear, provider id).
- `notification processed` per run (deliveries, failures, inbox rows); `notification failed` per failure (fixed code, or `unexpected` with the error); `notification skipped` (`phone_invalid`); `push device invalidated`; `realtime publish failed` (a realtime-only topic or `RealtimeService`).

## Testing

```ts
import { createNotificationsTestingModule } from '@turystack/nestjs-notifications/testing'

const notifications = createNotificationsTestingModule({
  topics: [shipmentDelivered],
  recipients: { users: [{ user_id: 'usr_1', email: 'ana@acme.com', phone: null, locale: 'pt-BR' }] },
})
const app = await Test.createTestingModule({ imports: [notifications.module], providers: [DeliverShipmentUseCase] }).compile()

await app.get(DeliverShipmentUseCase).execute(input)
await notifications.flush()

notifications.stores.inbox.records        // the inbox rows
notifications.emails                       // the rendered e-mails
notifications.whatsApp                     // the WhatsApp messages
notifications.stores.pushSender.sent       // the pushes
notifications.stores.realtime.published    // the realtime events
notifications.stores.deliveries.deliveries // every delivery and its status
```

- `sentOf(topic)` lists what was sent for a topic, flushed or not, with the payload typed by it — a use-case's test asserts on it instead of a spy on `send`.
- `send` lands in `queued`; `flush()` runs each notification through the worker after the trip through the event's schema. `pipeline.process(request)` runs one directly.
- `templates` registers templates without a topic, for a template's own test: `channels.render(template, properties, locale)` and `channels.send(template, properties, { identifier, locale, to })`.
- `alertSources` and `alertQueryRunner` (a fake, or the PostgreSQL runner) feed `NotificationAlertService`.
- `recipients` takes a directory (`users`, `organizations`, `workspaces`) or a port; `recipientGroups` the resolver standing for each group's domain provider (`[{ group: warehouseCustomers, resolver }]`, required for every group a topic points at); `stores` replaces any store; `clock` stamps the rows (default `2026-01-01T00:00:00.000Z`); `translator` gives real text (default `keyTranslator`: the key and its params).

## Peer dependencies

`@nestjs/common`, `@nestjs/core`, `@react-email/render`, `react`, `react-dom`, `react-email`, `reflect-metadata`, `zod`, `@turystack/exceptions`, `@turystack/nestjs-config`, `@turystack/nestjs-events`, `@turystack/nestjs-http`, `@turystack/nestjs-i18n`, `@turystack/nestjs-logger`. Optional:

- `@aws-sdk/client-sesv2` (SES) or `nodemailer` (SMTP), for e-mail;
- `@smithy/signature-v4`, `@smithy/hash-node` and `@aws-sdk/credential-provider-node`, for the AppSync publisher;
- `@turystack/nestjs-database` and `drizzle-orm`, for `/postgresql`;
- `@turystack/nestjs-server` and `@turystack/query-dsl`, for `/contract`;
- the same two plus `@turystack/nestjs-access`, for `/routes`.

APNs and FCM need nothing beyond Node.
