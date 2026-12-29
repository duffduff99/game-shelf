import { createShelf } from './app.js';
const env = process.env, port = Number(env.CONSOLE_PORT) || 8080, admin = Number(env.ADMIN_PORT) || 8081;
const shelf = await createShelf({ dataDir: env.DATA_DIR || './data', password: env.ADMIN_PASSWORD, publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''), idleMs: (Number(env.IDLE_MINUTES) || 5) * 60e3 });
shelf.consoleServer.listen(port, () => console.log(`Console on port ${port}`)); shelf.adminServer.listen(admin, () => console.log(`Admin on port ${admin}`));
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, async () => { await shelf.close(); process.exit(0); });
