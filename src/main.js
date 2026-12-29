import { createShelf } from './app.js';
const env = process.env, port = Number(env.CONSOLE_PORT) || 8080, admin = Number(env.ADMIN_PORT) || 8081;
// The admin page can install code, so it only runs when asked for, and never with a missing or example password.
const wanted = /^(1|true|yes|on)$/i.test((env.ADMIN_ENABLED || '').trim()), usable = !!env.ADMIN_PASSWORD && env.ADMIN_PASSWORD !== 'change-me';
const shelf = await createShelf({ dataDir: env.DATA_DIR || './data', password: wanted && usable ? env.ADMIN_PASSWORD : null, adultPin: env.ADULT_PIN || '', adultMinutes: Number(env.ADULT_MINUTES) || 30, publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''), idleMs: (Number(env.IDLE_MINUTES) || 5) * 60e3 });
shelf.consoleServer.listen(port, () => console.log(`Console on port ${port}`));
if (shelf.adminServer) shelf.adminServer.listen(admin, () => console.log(`Admin page is ON, port ${admin}. Set ADMIN_ENABLED=false when you are done.`));
else console.log(wanted ? 'Admin page is OFF: set ADMIN_PASSWORD to a password of your own first.' : 'Admin page is OFF. Set ADMIN_ENABLED=true to add or change games.');
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, async () => { await shelf.close(); process.exit(0); });
if (env.ADULT_PIN && !/^\d{4,12}$/.test(env.ADULT_PIN)) console.log('ADULT_PIN must be 4 to 12 digits. Grown-ups\' games stay locked until it is.');
