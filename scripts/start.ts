// `npm start`: build the web app if needed, then serve your data on
// http://127.0.0.1:4310 (or SECONDBRAIN_PORT).
import { configFromEnv, startServer } from '../src/server/main.ts';
import { ensureWebBuild } from './build-web.ts';
import { backgroundPaths, runningSupervisor } from '../src/server/background.ts';

const config = configFromEnv();
const background = runningSupervisor(backgroundPaths(config.dataDir).pidFile);
if (background && process.env.SECONDBRAIN_BACKGROUND !== '1') {
  console.log(`Second Brain already runs in the background: http://127.0.0.1:${config.port}`);
  console.log('To run it here instead, first stop the background copy: npm run background -- --off');
  process.exit(0);
}
await ensureWebBuild();
const { close } = startServer(config);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    close();
    process.exit(0);
  });
}
