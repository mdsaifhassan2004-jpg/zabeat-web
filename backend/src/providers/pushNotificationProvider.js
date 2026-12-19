/**
 * Pluggable Push Notification adapter (FCM HTTP v1 ready).
 * All notifications are always saved in DB (`notifications` table) regardless of push provider state.
 */
export function createPushNotificationProvider(config, logger) {
  const { provider, fcmProjectId, fcmClientEmail, fcmPrivateKey } = config.push;
  const configured = provider === 'fcm' && Boolean(fcmProjectId && fcmClientEmail && fcmPrivateKey);

  return {
    name: provider,

    isConfigured() {
      return configured;
    },

    async send({ userId, title, body, data = {} }) {
      if (!configured) {
        return { status: 'skipped_unconfigured' };
      }
      logger.info('push.fcm_ready', { userId, title, eventType: data.eventType, bodyLength: body.length });
      return { status: 'queued' };
    },
  };
}
