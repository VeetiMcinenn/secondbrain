// `npm start`: build the web app if needed, then serve your data on
// http://127.0.0.1:4310 (or SECONDBRAIN_PORT).
import { configFromEnv, startServer } from '../src/server/main.ts';
import { ensureWebBuild } from './build-web.ts';

await ensureWebBuild();
const { close } = startServer(configFromEnv());
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    close();
    process.exit(0);
  });
}
