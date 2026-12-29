const { Markup } = require('telegraf');
const { contactKeyboard, locationKeyboard, userMainMenu } = require('../../keyboards/menus');
const { withChatAction } = require('../../utils/ui');

function isOwnerId(userId, config) {
  return (config.OWNER_IDS || []).map(String).includes(String(userId));
}

function isVerified(user) {
  const v = user?.verification || {};
  return Boolean(v.phone && v.location && typeof v.location.latitude === 'number' && typeof v.location.longitude === 'number');
}

async function resolveBotThumbnail(ctx, config, notifier) {
  if (notifier?.botPhotoFileId) return notifier.botPhotoFileId;
  if (config.FALLBACK_THUMBNAIL_URL) return config.FALLBACK_THUMBNAIL_URL;
  try {
    const me = await ctx.telegram.getMe();
    const photos = await ctx.telegram.getUserProfilePhotos(me.id, 0, 1);
    const sizes = photos?.photos?.[0];
    if (sizes && sizes.length) return sizes[sizes.length - 1].file_id;
  } catch {}
  return null;
}

async function promptVerification(ctx, user, config) {
  const v = user.verification || {};
  if (!v.phone) {
    return ctx.reply(`<b>${config.WATERMARK} • VERIFIKASI (1/2)</b>\nWajib kirim <b>kontak asli</b> lewat tombol di bawah.`, { parse_mode: 'HTML', ...contactKeyboard() });
  }
  return ctx.reply(`<b>${config.WATERMARK} • VERIFIKASI (2/2)</b>\nKontak tersimpan. Wajib kirim <b>lokasi realtime</b> lewat tombol di bawah.`, { parse_mode: 'HTML', ...locationKeyboard() });
}

async function sendHomeCard(ctx, user, config, isEdit = false, notifier = null) {
  const owner = isOwnerId(ctx.from.id, config);
  const settings = ctx.state?.settings || { MIN_TOPUP: 5000 };
  const caption = [
    `<b>${config.BRAND_NAME}</b>${owner ? ' • <b>OWNER</b>' : ''}`,
    `ID: <code>${user.id}</code> • Status: ${owner ? '👑 Owner' : user.frozen ? '❄️ Frozen' : '✅ Aktif'}`,
    `Saldo: <b>Rp${Number(user.balance || 0).toLocaleString('id-ID')}</b> | Tertahan: <b>Rp${Number(user.lockedBalance || 0).toLocaleString('id-ID')}</b>`,
    `Mode: <code>${config.MIDTRANS?.IS_SANDBOX ? 'Sandbox' : 'Production'}</code> • Min QRIS: Rp${Number(settings.MIN_TOPUP).toLocaleString('id-ID')}`
  ].join('\n');

  const kb = userMainMenu(owner, config.BRAND_NAME);
  if (isEdit && ctx.callbackQuery) {
    return ctx.editMessageCaption(caption, { parse_mode: 'HTML', ...kb }).catch(() => {});
  }
  const thumb = await resolveBotThumbnail(ctx, config, notifier);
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

    // Owner selalu lolos tanpa registrasi, maintenance, maupun freeze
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
      if (ctx.callbackQuery) await ctx.answerCbQuery('Verifikasi kontak & lokasi dulu.', { show_alert: true }).catch(() => {});
      return promptVerification(ctx, user, config);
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
    if (!owner && !isVerified(user)) {
      return withChatAction(ctx, 'typing', () => promptVerification(ctx, user, config));
    }
    return withChatAction(ctx, 'upload_photo', () => sendHomeCard(ctx, user, config, false, notifier));
  });

  bot.on('contact', async (ctx) => {
    const uid = String(ctx.from.id);
    if (isOwnerId(uid, config)) return;
    const c = ctx.message.contact;
    if (!c || Number(c.user_id) !== Number(ctx.from.id)) {
      return ctx.reply('❌ Kontak harus milik akun Telegram kamu sendiri.', contactKeyboard());
    }
    const user = await store.updateUserVerification(uid, { phone: c.phone_number, phoneVerifiedAt: new Date().toISOString() });
    return withChatAction(ctx, 'typing', () => promptVerification(ctx, user, config));
  });

  bot.on('location', async (ctx) => {
    const uid = String(ctx.from.id);
    if (isOwnerId(uid, config)) return;
    const user = await store.getOrCreateUser(uid, { username: ctx.from.username || '', firstName: ctx.from.first_name || '' });
    if (!user.verification?.phone) return ctx.reply('Kirim kontak asli dulu (1/2).', contactKeyboard());

    const loc = ctx.message.location;
    const updated = await store.updateUserVerification(uid, {
      location: { latitude: loc.latitude, longitude: loc.longitude, isLive: Boolean(loc.live_period), updatedAt: new Date().toISOString() }
    });

    notifier?.notifyRegisterSuccess({ userId: uid, displayName: ctx.from.first_name || ctx.from.username || 'Pengguna', phone: updated.verification?.phone });
    await ctx.reply('✅ Registrasi selesai.', Markup.removeKeyboard());
    return withChatAction(ctx, 'upload_photo', () => sendHomeCard(ctx, updated, config, false, notifier));
  });

  bot.on('edited_message', async (ctx) => {
    const e = ctx.editedMessage;
    if (!e?.location || !e?.from) return;
    await store.updateUserVerification(String(e.from.id), {
      location: { latitude: e.location.latitude, longitude: e.location.longitude, isLive: true, updatedAt: new Date().toISOString() }
    }).catch(() => {});
  });
}

module.exports = { isOwnerId, isVerified, guardUser, sendHomeCard, registerOnboarding };
