import { createApp } from './app.js';
import { config } from './config.js';
import { closeDatabase, getDb, prepareDatabase } from './db.js';
import { settleMarketOrders } from './market.js';
import { notify } from './social.js';

await prepareDatabase();

function sweepMarket() {
  try {
    settleMarketOrders(getDb(), { notify });
  } catch (error) {
    console.error('[market] automatic settlement failed:', error.message);
  }
}

sweepMarket();
const marketSweep = setInterval(sweepMarket, 60_000).unref();

const app = createApp();

const server = app.listen(config.port, config.host, () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : config.port;
  console.log(`[api] 十一校园墙 API listening on http://localhost:${actualPort}`);
  console.log(`[api] data directory: ${config.dataDir}`);
  if (!config.isProduction) {
    console.log('[api] frontend dev server: http://localhost:5173');
  }
});

function shutdown(signal) {
  console.log(`\n[api] ${signal} received, shutting down...`);
  clearInterval(marketSweep);
  server.close(() => {
    closeDatabase();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
