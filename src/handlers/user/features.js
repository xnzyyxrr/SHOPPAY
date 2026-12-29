const crypto = require('crypto');
const { Markup } = require('telegraf');
const { chargeQris, getTransactionStatus, cancelTransaction } = require('../../services/midtrans');
const { qrisActionKeyboard } = require('../../keyboards/menus');
const { renderScreen, withChatAction, NavHistory } = require('../../utils/ui');
const { sendHomeCard } = require('./onboarding');

async function sendQrisInvoiceCard(ctx, { config, orderId, amount, fee, netAmount, qrUrl }) {
  const caption = [
    `🧾 TAGIHAN QRIS • ${config.WATERMARK}`,
    `Order ID: <code>${orderId}</code>`,
    `Nominal: Rp${Number(amount).toLocaleString('id-ID')}`,
    `Fee: Rp${Number(fee).toLocaleString('id-ID')} • Masuk: Rp${Number(netAmount).toLocaleString('id-ID')}`,
    `Status: Menunggu Pembayaran`
  ].join('\n');
  const kb = qrisActionKeyboard(orderId);
  if (qrUrl) return ctx.replyWithPhoto(qrUrl, { caption, parse_mode: 'HTML', ...kb }).catch(() => ctx.reply(caption, { parse_mode: 'HTML', ...kb }));
  return ctx.reply(caption, { parse_mode: 'HTML', ...kb });
}

function registerUserFeatures(bot, { store, config }) {
  const pendingInput = new Map(); // isolasi input per userId
  const inFlightOrders = new Set(); // cegah klik ganda cek/batal bersamaan
  const nav = new NavHistory(10);
  const thumb = config.THUMBNAIL_URL || null;

  bot.action('u:home', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const uid = String(ctx.from.id);
    pendingInput.delete(uid);
    ctx.state.settings = store.getSettings();
    const u = await store.getOrCreateUser(uid, { username: ctx.from.username || '', firstName: ctx.from.first_name || '' });
    return withChatAction(ctx, 'upload_photo', () => sendHomeCard(ctx, u, config, true));
  });

  bot.action('u:about', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    nav.push(ctx.from.id, 'u:about');
    return renderScreen(ctx, {
      photo: thumb,
      text: `<b>ℹ️ ABOUT ${config.BRAND_NAME}</b>\nLedger saldo, QRIS Midtrans, dan API developer.\nWatermark: <code>${config.WATERMARK}</code>`,
      backTo: 'u:home',
      nextTo: 'u:guide'
    });
  });

  bot.action('u:guide', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    nav.push(ctx.from.id, 'u:guide');
    const s = store.getSettings();
    return renderScreen(ctx, {
      photo: thumb,
      text: `<b>📖 CARA PAKAI ${config.BRAND_NAME}</b>\n1. /start → kontak asli (1/2) & lokasi (2/2).\n2. Buat QRIS (min. Rp${Number(s.MIN_TOPUP).toLocaleString('id-ID')}).\n3. API Key, Webhook, & WD (min. Rp${Number(s.MIN_WD).toLocaleString('id-ID')}).`,
      backTo: 'u:about',
      nextTo: 'u:qris'
    });
  });

  bot.action('u:profile', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const u = store.getUser(ctx.from.id);
    return renderScreen(ctx, {
      photo: thumb,
      text: `<b>💰 PROFIL & SALDO • ${config.WATERMARK}</b>\nID: <code>${u.id}</code>\nSaldo: <b>Rp${Number(u.balance).toLocaleString('id-ID')}</b>\nTertahan: <b>Rp${Number(u.lockedBalance).toLocaleString('id-ID')}</b>`,
      backTo: 'u:home'
    });
  });

  bot.action('u:qris', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const s = store.getSettings();
    pendingInput.set(String(ctx.from.id), { mode: 'qris' });
    return renderScreen(ctx, {
      photo: thumb,
      text: `<b>🧾 BUAT QRIS • ${config.WATERMARK}</b>\nPilih preset atau ketik nominal (Rp${Number(s.MIN_TOPUP).toLocaleString('id-ID')} - Rp${Number(s.MAX_TOPUP).toLocaleString('id-ID')}).`,
      keyboardRows: [[
        { text: 'Rp10.000', callback_data: 'qris_preset:10000' },
        { text: 'Rp25.000', callback_data: 'qris_preset:25000' },
        { text: 'Rp50.000', callback_data: 'qris_preset:50000' }
      ]],
      backTo: 'u:home'
    });
  });

  bot.action(/^qris_preset:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const amount = Number(ctx.match[1]);
    return renderScreen(ctx, {
      photo: thumb,
      text: `<b>KONFIRMASI QRIS • ${config.WATERMARK}</b>\nNominal: <b>Rp${amount.toLocaleString('id-ID')}</b>`,
      backTo: 'u:qris',
      nextTo: `qris_gen:${amount}`
    });
  });

  bot.action(/^qris_gen:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const amount = Number(ctx.match[1]);
    const uid = String(ctx.from.id);
    pendingInput.delete(uid);
    const s = store.getSettings();
    const orderId = `SP-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const fee = Math.round(s.TOPUP_FEE_FLAT + (amount * s.TOPUP_FEE_PERCENT) / 100);
    const netAmount = Math.max(0, amount - fee);
    const r = await withChatAction(ctx, 'upload_photo', () =>
      chargeQris({ serverKey: config.MIDTRANS.SERVER_KEY, isSandbox: config.MIDTRANS.IS_SANDBOX, orderId, amount, customerName: ctx.from.first_name || 'User', email: config.MIDTRANS.DEFAULT_EMAIL })
    );
    if (!r.ok) return ctx.reply(`Gagal QRIS: ${r.data?.status_message || 'Error'}`);
    const qrUrl = (r.data.actions || []).find((a) => a.name === 'generate-qr-code')?.url || null;
    await store.createTransaction({ orderId, userId: uid, source: 'bot', amount, fee, netAmount, status: 'pending', qrUrl, createdAt: new Date().toISOString() });
    return sendQrisInvoiceCard(ctx, { config, orderId, amount, fee, netAmount, qrUrl });
  });

  bot.action('u:wd', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const s = store.getSettings();
    pendingInput.set(String(ctx.from.id), { mode: 'wd' });
    return withChatAction(ctx, 'typing', () => ctx.reply(`💸 Format WD: <code>TUJUAN|NOMINAL</code>\nMin WD: Rp${Number(s.MIN_WD).toLocaleString('id-ID')}`, { parse_mode: 'HTML' }));
  });

  bot.action('u:api', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const u = store.getUser(ctx.from.id);
    const masked = u.api?.key ? `${u.api.key.slice(0, 11)}...${u.api.key.slice(-4)}` : 'Belum ada';
    const endpoint = config.BASE_URL ? `POST ${config.BASE_URL}/api/v1/qris/create` : 'Belum diatur';
    return withChatAction(ctx, 'typing', () =>
      ctx.reply(`<b>🔑 API • ${config.WATERMARK}</b>\nKey: <code>${masked}</code>\nWebhook: <code>${u.api?.webhookUrl || '-'}</code>\nEndpoint: <code>${endpoint}</code>`, {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [Markup.button.callback('✨ Rotate', 'u:api_gen'), Markup.button.callback('🗑️ Revoke', 'u:api_rev')],
          [Markup.button.callback('🌐 Set Webhook', 'u:api_wh')],
          [Markup.button.callback('⬅️ Menu Utama', 'u:home')]
        ])
      })
    );
  });

  bot.action('u:api_gen', async (ctx) => {
    const key = await store.generateApiKey(ctx.from.id);
    await ctx.answerCbQuery('API Key dibuat').catch(() => {});
    return ctx.reply(`🔑 API Key baru:\n<code>${key}</code>`, { parse_mode: 'HTML' });
  });

  bot.action('u:api_rev', async (ctx) => {
    await store.revokeApiKey(ctx.from.id);
    await ctx.answerCbQuery('Dicabut').catch(() => {});
    return ctx.reply('🗑️ API Key dicabut.');
  });

  bot.action('u:api_wh', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    pendingInput.set(String(ctx.from.id), { mode: 'webhook' });
    return ctx.reply('🌐 Kirim URL Webhook HTTPS (atau <code>-</code> untuk hapus):', { parse_mode: 'HTML' });
  });

  bot.action('u:history', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const u = store.getUser(ctx.from.id);
    const lines = (u.mutations || []).slice(0, 8).map((m) => `• [${m.type}] Rp${Number(m.amount).toLocaleString('id-ID')}`);
    return renderScreen(ctx, { photo: thumb, text: `<b>📜 RIWAYAT • ${config.WATERMARK}</b>\n` + (lines.join('\n') || 'Kosong'), backTo: 'u:home' });
  });

  bot.action('u:help', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const s = store.getSettings();
    return renderScreen(ctx, { photo: thumb, text: `❓ Bantuan <b>${config.WATERMARK}</b>: ${s.SUPPORT_CONTACT}`, backTo: 'u:home' });
  });

  bot.action(/^qris_check:(.+)$/, async (ctx) => {
    const orderId = ctx.match[1];
    if (inFlightOrders.has(orderId)) return ctx.answerCbQuery('Sedang diproses...', { show_alert: false });
    inFlightOrders.add(orderId);
    try {
      const tx = store.getTransaction(orderId);
      if (!tx || tx.userId !== String(ctx.from.id)) return ctx.answerCbQuery('Tidak ditemukan.', { show_alert: true });
      const r = await getTransactionStatus({ serverKey: config.MIDTRANS.SERVER_KEY, isSandbox: config.MIDTRANS.IS_SANDBOX, orderId });
      return ctx.answerCbQuery(`Status: ${r.data?.transaction_status || tx.status}`, { show_alert: true });
    } finally {
      inFlightOrders.delete(orderId);
    }
  });

  bot.action(/^qris_cancel:(.+)$/, async (ctx) => {
    const orderId = ctx.match[1];
    if (inFlightOrders.has(orderId)) return ctx.answerCbQuery('Sedang diproses...', { show_alert: false });
    inFlightOrders.add(orderId);
    try {
      const tx = store.getTransaction(orderId);
      if (!tx || tx.userId !== String(ctx.from.id)) return ctx.answerCbQuery('Tidak ditemukan.', { show_alert: true });
      if (tx.status !== 'pending') return ctx.answerCbQuery(`Status: ${tx.status}`, { show_alert: true });
      const r = await cancelTransaction({ serverKey: config.MIDTRANS.SERVER_KEY, isSandbox: config.MIDTRANS.IS_SANDBOX, orderId });
      if (r.status === 412) return ctx.answerCbQuery('Cek status dulu di Midtrans.', { show_alert: true });
      const changed = await store.transitionStatusIf(orderId, 'pending', 'cancelled', { cancelledAt: new Date().toISOString() });
      if (!changed) return ctx.answerCbQuery('Status sudah berubah.', { show_alert: true });
      await ctx.answerCbQuery('Dibatalkan.').catch(() => {});
      const txt = `❌ <b>QRIS DIBATALKAN</b> • <i>${config.WATERMARK}</i>\nOrder: <code>${orderId}</code>`;
      return ctx.editMessageCaption(txt, { parse_mode: 'HTML' }).catch(() => ctx.editMessageText(txt, { parse_mode: 'HTML' }).catch(() => {}));
    } finally {
      inFlightOrders.delete(orderId);
    }
  });

  bot.on('text', async (ctx, next) => {
    const uid = String(ctx.from.id);
    const state = pendingInput.get(uid);
    if (!state) return next();
    pendingInput.delete(uid);

    const text = (ctx.message.text || '').trim();
    const s = store.getSettings();

    if (state.mode === 'qris') {
      const amount = Number(text.replace(/[^\d]/g, ''));
      if (!amount || amount < s.MIN_TOPUP || amount > s.MAX_TOPUP) return ctx.reply('Nominal tidak valid.');
      const orderId = `SP-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const fee = Math.round(s.TOPUP_FEE_FLAT + (amount * s.TOPUP_FEE_PERCENT) / 100);
      const netAmount = Math.max(0, amount - fee);
      const r = await withChatAction(ctx, 'upload_photo', () =>
        chargeQris({ serverKey: config.MIDTRANS.SERVER_KEY, isSandbox: config.MIDTRANS.IS_SANDBOX, orderId, amount, customerName: ctx.from.first_name || 'User', email: config.MIDTRANS.DEFAULT_EMAIL })
      );
      if (!r.ok) return ctx.reply(`Gagal QRIS: ${r.data?.status_message || 'Error'}`);
      const qrUrl = (r.data.actions || []).find((a) => a.name === 'generate-qr-code')?.url || null;
      await store.createTransaction({ orderId, userId: uid, source: 'bot', amount, fee, netAmount, status: 'pending', qrUrl, createdAt: new Date().toISOString() });
      return sendQrisInvoiceCard(ctx, { config, orderId, amount, fee, netAmount, qrUrl });
    }

    if (state.mode === 'wd') {
      const [dest, rawAmt] = text.split('|').map((x) => (x || '').trim());
      const amount = Number((rawAmt || '').replace(/[^\d]/g, ''));
      if (!dest || !amount || amount < s.MIN_WD) return ctx.reply('Format/nominal WD salah.');
      const res = await store.createWithdrawal(uid, amount, s.WD_FEE_FLAT, dest);
      if (res.error) return ctx.reply(`❌ ${res.error}`);
      for (const oid of config.OWNER_IDS || []) {
        await bot.telegram.sendMessage(oid, `💸 WD <code>${res.wd.wdId}</code> dari <code>${uid}</code>: Rp${amount.toLocaleString('id-ID')} → ${dest}`, { parse_mode: 'HTML' }).catch(() => {});
      }
      return ctx.reply(`✅ WD <code>${res.wd.wdId}</code> diajukan.`, { parse_mode: 'HTML' });
    }

    if (state.mode === 'webhook') {
      const url = text === '-' ? '' : text;
      await store.setUserWebhook(uid, url);
      return ctx.reply(url ? `✅ Webhook: <code>${url}</code>` : '✅ Webhook dihapus.', { parse_mode: 'HTML' });
    }
  });
}

module.exports = { registerUserFeatures };
