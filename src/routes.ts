/**
 * `@turystack/nestjs-notifications/routes` — the API side of `/contract`:
 * the controllers of the inbox, preference and push device routes, per
 * audience. Behind its own entry: it loads `@turystack/nestjs-access` and
 * `@turystack/nestjs-server`, which a workers app does not need.
 */
export {
	createNotificationAudienceController,
	notificationResponseOf,
	pushDeviceResponseOf,
} from '@/routes/notification.controller.js'
export { NotificationRoutesModule } from '@/routes/notification-routes.module.js'
