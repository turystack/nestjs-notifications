/**
 * `@turystack/nestjs-notifications/realtime` — AppSync Events: the IAM
 * publisher behind `RealtimeService` and the realtime channel of topics,
 * the Lambda authorizer of the WebSocket, and the channel helpers.
 */
export {
	type AppSyncCredentials,
	type AppSyncCredentialsProvider,
	AppSyncRealtimePublisher,
	type AppSyncRealtimePublisherOptions,
	RealtimePublishError,
	regionOfEndpoint,
} from '@/realtime/appsync.realtime.publisher.js'
export {
	type CapturedRealtimeEvent,
	MemoryNotificationRealtimePublisher,
} from '@/realtime/memory.realtime.publisher.js'
export {
	createRealtimeAuthorizer,
	type RealtimeAuthorizerEvent,
	type RealtimeAuthorizerOptions,
	type RealtimeAuthorizerResult,
} from '@/realtime/realtime.authorizer.js'
export {
	createRealtimeAuthorizerHandler,
	type RealtimeAuthorizerHandlerOptions,
	type RealtimeRoomAuthorizer,
	type RealtimeRoomSubscription,
} from '@/realtime/realtime.authorizer-handler.js'
export {
	createRealtimePublisher,
	type RealtimeChannelOptions,
} from '@/realtime/realtime.factory.js'
export {
	decodeRealtimeSegment,
	encodeRealtimeSegment,
	isRealtimeChannel,
	type NotificationRealtimePublisher,
	REALTIME_CHANNEL_MAX_SEGMENTS,
	REALTIME_SEGMENT_MAX_LENGTH,
	type RealtimeEvent,
	realtimeChannel,
	realtimeNamespaceOf,
	USER_REALTIME_NAMESPACE,
	userRealtimeChannel,
} from '@/realtime/realtime.publisher.js'
export { RealtimeService } from '@/realtime/realtime.service.js'
