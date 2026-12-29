const path = require('path');
const express = require('express');
const { Telegraf } = require('telegraf');
const CONFIG = require('./src/config/config');
const { Store } = require('./src/storage/store');
const { TelegramNotifier } = require('./src/services/notifier');
const { registerRoutes } = require('./src/routes/webhook');
const { registerOnboarding, guardUser } = require('./src/handlers/user/onboarding');
const { registerUserFeatures } = require('./src/handlers/user/features');
const { registerOwnerPanel } = require('./src/handlers/owner/panel');

const store = new Store(path.join(__dirname, 'data', 'db.json'), CONFIG.DEFAULTS);
store.init();

const bot = new Telegraf(CONFIG.BOT_TOKEN);
const notifier = new TelegramNotifier(bot, CONFIG);

const app = express();
app.use(express.json());

const deps = { bot, store, config: CONFIG, notifier };
registerRoutes(app, deps);
registerOnboarding(bot, deps);

bot.action(/^u:/, guardUser(store, CONFIG));
bot.action(/^qris_/, guardUser(store, CONFIG));
bot.action(/^wd_(method|custom|amt|submit):/, guardUser(store, CONFIG));

registerUserFeatures(bot, deps);
registerOwnerPanel(bot, deps);

bot.catch((err, ctx) => {
  console.error(`[${CONFIG.WATERMARK}][BOT_ERR] update=${ctx.updateType}`, err?.message || err);
});

app.listen(CONFIG.PORT, () => console.log(`[${CONFIG.WATERMARK}] HTTP listening on :${CONFIG.PORT}`));

bot.launch().then(async () => {
  await notifier.initBotProfile();
  console.log(`[${CONFIG.WATERMARK}] Telegram bot started`);
});

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
