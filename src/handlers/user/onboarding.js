const { Markup } = require('telegraf');
const { regStartKeyboard, contactKeyboard, locationKeyboard, userMainMenu } = require('../../keyboards/menus');
const { withChatAction } = require('../../utils/ui');

function isOwnerId(userId, config) { return (config.OWNER_IDS || []).map(String).includes(String(userId)); }
function isVerified(user) {
  const v = user?.verification || {};
  return Boolean(v.phone && v.location && typeof v.location.latitude === 'number' && typeof v.location.longitude === 'number');
}

async function sendRegistrationIntro(ctx, config) {
  const text = `<b>${config.BRAND_NAME}</b> • <i>${config.WATERMARK}</i>\nBot gateway pembayaran QRIS, saldo ledger, API Key, & penarikan dana.\nKlik <b>REGISTRASI</b> untuk verifikasi kontak & lokasi.`;
  const thumb = config.THUMBNAIL_URL || null;
  const kb = regStartKeyboard();
  if (thumb) return ctx.replyWithPhoto(thumb, { caption: text, parse_mode: 'HTML', ...kb }).catch(() => ctx.reply(text, { parse_mode: 'HTML', ...kb }));
  return ctx.reply(text, { parse_mode: 'HTML', ...kb });
}

async function sendHomeCard(ctx, user, config, isEdit = false) {
  const owner = isOwnerId(ctx.from.id, config);
  const caption = `<b>${config.BRAND_NAME}</b>${owner ? ' • <b>OWNER</b>' : ''}\nSALDO: <b>Rp${Number(user.balance || 0).toLocaleString('id-ID')}</b>\nSALDO PENDING: <b>Rp${Number(user.lockedBalance || 0).toLocaleString('id-ID')}</b>`;
  const kb = userMainMenu(owner);
  const thumb = config.THUMBNAIL_URL || null;
  if (isEdit && ctx.callbackQuery?.message) {
    const msg = ctx.callbackQuery.message;
    const hasPhoto = Boolean(msg.photo && msg.photo.length);
    try {
      if (hasPhoto && thumb) return await ctx.editMessageMedia({ type: 'photo', media: thumb, caption, parse_mode: 'HTML' }, { reply_markup: kb.reply_markup });
      if (hasPhoto) return await ctx.editMessageCaption(caption, { parse_mode: 'HTML', ...kb });
      return await ctx.editMessageText(caption, { parse_mode: 'HTML', ...kb });
    } catch (err) { if ((err?.description || '').includes('message is not modified')) return; }
  }
  if (thumb) return ctx.replyWithPhoto(thumb, { caption, parse_mode: 'HTML', ...kb }).catch(() => ctx.reply(caption, { parse_mode: 'HTML', ...kb }));
  return ctx.reply(caption, { parse_mode: 'HTML', ...kb });
}

function guardUser(store, config) {
  return async (ctx, next) => {
    const uid = String(ctx.from?.id || '');
    if (!uid) return;
    const owner = isOwnerId(uid, config);
    const settings = store.getSettings();
    ctx.state.settings = settings;
    const user = await store.getOrCreateUser(uid, { username: ctx.from.username || '', firstName: ctx.from.first_name || '' });
    ctx.state.user = user;
    ctx.state.isOwner = owner;
    if (owner) return next();
    if (settings.MAINTENANCE) {
      if (ctx.callbackQuery) await ctx.answerCbQuery('Sedang maintenance.', { show_alert: true }).catch(() => {});
      return ctx.reply(`🛠️ ${config.WATERMARK} sedang maintenance.`);
    }
    if (user.frozen) {
      if (ctx.callbackQuery) await ctx.answerCbQuery('Akun dibekukan.', { show_alert: true }).catch(() => {});
      return ctx.reply(`❄️ Akun ${config.WATERMARK} dibekukan.`);
    }
    if (!isVerified(user)) {
      if (ctx.callbackQuery) await ctx.answerCbQuery('Registrasi dulu.', { show_alert: true }).catch(() => {});
      return sendRegistrationIntro(ctx, config);
    }
    return next();
  };
}

function registerOnboarding(bot, { store, config, notifier }) {
  bot.start(async (ctx) => {
    const uid = String(ctx.from.id);
    const owner = isOwnerId(uid, config);
    const user = await store.getOrCreateUser(uid, { username: ctx.from.username || '', firstName: ctx.from.first_name || '' });
    ctx.state.settings = store.getSettings();
    if (!owner && !isVerified(user)) return withChatAction(ctx, 'typing', () => sendRegistrationIntro(ctx, config));
    return withChatAction(ctx, 'typing', () => sendHomeCard(ctx, user, config, false));
  });

  bot.action('reg:start', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const user = store.getUser(ctx.from.id);
    if (!user?.verification?.phone) return withChatAction(ctx, 'typing', () => ctx.reply('Kirim kontak terlebih dahulu:', contactKeyboard()));
    return withChatAction(ctx, 'typing', () => ctx.reply('Kirim lokasi sekarang:', locationKeyboard()));
  });

  bot.action('reg:cancel', async (ctx) => {
    await ctx.answerCbQuery('Registrasi dibatalkan.').catch(() => {});
    return ctx.reply('Registrasi dibatalkan.', Markup.removeKeyboard());
  });

  bot.on('contact', async (ctx) => {
    const uid = String(ctx.from.id);
    if (isOwnerId(uid, config)) return;
    const c = ctx.message.contact;
    if (!c || Number(c.user_id) !== Number(ctx.from.id)) return ctx.reply('❌ Kontak harus milik akun kamu sendiri.', contactKeyboard());
    await store.updateUserVerification(uid, { phone: c.phone_number, phoneVerifiedAt: new Date().toISOString() });
    return withChatAction(ctx, 'typing', () => ctx.reply('✅ Kontak tersimpan. Sekarang kirim lokasi:', locationKeyboard()));
  });

  bot.on('location', async (ctx) => {
    const uid = String(ctx.from.id);
    if (isOwnerId(uid, config)) return;
    const user = await store.getOrCreateUser(uid, { username: ctx.from.username || '', firstName: ctx.from.first_name || '' });
    if (!user.verification?.phone) return ctx.reply('Kirim kontak dulu.', contactKeyboard());
    const loc = ctx.message.location;
    const updated = await store.updateUserVerification(uid, { location: { latitude: loc.latitude, longitude: loc.longitude, isLive: Boolean(loc.live_period), updatedAt: new Date().toISOString() } });
    notifier?.notifyRegisterSuccess({ userId: uid, displayName: ctx.from.first_name || ctx.from.username || 'Pengguna', phone: updated.verification?.phone });
    await ctx.reply('✅ Registrasi selesai.', Markup.removeKeyboard());
    return withChatAction(ctx, 'typing', () => sendHomeCard(ctx, updated, config, false));
  });
}

module.exports = { isOwnerId, isVerified, guardUser, sendHomeCard, registerOnboarding };
