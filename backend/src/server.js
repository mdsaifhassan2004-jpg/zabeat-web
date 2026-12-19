import { loadConfig } from './config/env.js';
import { createZabeatApp } from './app.js';

const config = loadConfig();
const app = await createZabeatApp(config);

app.server.listen(config.port, config.host, () => {
  app.logger.info('zabeat.started', {
    url: `http://${config.host}:${config.port}`,
    env: config.nodeEnv,
    dbClient: config.dbClient,
    paymentProvider: config.payment.provider,
    smsProvider: config.sms.provider,
    pushProvider: config.push.provider,
    adminPanelServed: config.serveAdminPanel,
  });
});

function shutdown(signal) {
  app.logger.info('zabeat.shutting_down', { signal });
  app.close().then(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
