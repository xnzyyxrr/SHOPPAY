const crypto = require('crypto');
const { Markup } = require('telegraf');
const { chargeQris, getTransactionStatus, cancelTransaction } = require('../../services/midtrans');
const { formatRemaining } = require('../../services/qrisExpiry');
const {
  WD_METHODS,
  qrisActionKeyboard,
  wdMethodKeyboard,
  wdAmountKeyboard,
  wdConfirmKeyboard
} = require('../../keyboards/menus');
const { renderScreen, withChatAction, NavHistory } = require('../../utils/ui');
const { sendHomeCard } = require('./onboarding');

async function sendQrisInvoiceCard(ctx, { config, orderId, amount, fee, netAmount, qrUrl, expiresAt }) {
  const remaining = formatRemaining(expiresAt - Date.now());
  const caption = [
    `🧾 TAGIHAN QRIS • ${config.WATERMARK}`,
    `Order ID: <code>${orderId}</code>`,
    `Nominal: Rp${Number(amount).toLocaleString('id-ID')}`,
    `Fee: Rp${Number(fee).toLocaleString('id-ID')} • Masuk: Rp${Number(netAmount).toLocaleString('id-ID')}`,
    `Sisa Waktu: <b>${remaining}</b>`,
    `Status: Menunggu Pembayaran`
  ].join('\n');
  const kb = qrisActionKeyboard(orderId);
  const sent = qrUrl
    ? await ctx.replyWithPhoto(qrUrl, { caption, parse_mode: 'HTML', ...kb }).catch(() => ctx.reply(caption, { parse_mode: 'HTML', ...kb }))
    : await ctx.reply(caption, { parse_mode: 'HTML', ...kb });

  return {
    sent,
    messageMeta: {
      chatId: sent?.chat?.id,
      messageId: sent?.message_id,
      hasPhoto: Boolean(sent?.photo && sent.photo.length)
    }
  };
}

function registerUserFeatures(bot, { store, config, qrisExpiry }) {
  const pendingInput = new Map();
  const inFlightOrders = new Set();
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
      text: `<b>📖 CARA PAKAI ${config.BRAND_NAME}</b>\n1. /start → kontak asli (1/2) & lokasi (2/2).\n2. Buat QRIS (min. Rp${Number(s.MIN_TOPUP).toLocaleString('id-ID')}, auto-cancel 5 menit).\n3. API Key, Webhook, & WD (min. Rp${Number(s.MIN_WD).toLocaleString('id-ID')}).`,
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
    const nowIso = new Date().toISOString();
    const expiresAt = Date.now() + 5 * 60 * 1000;
    const tx = await store.createTransaction({ orderId, userId: uid, source: 'bot', amount, fee, netAmount, status: 'pending', qrUrl, createdAt: nowIso, expiresAt });
    const { messageMeta } = await sendQrisInvoiceCard(ctx, { config, orderId, amount, fee, netAmount, qrUrl, expiresAt });
    const updatedTx = await store.updateTransaction(orderId, { messageMeta }) || { ...tx, messageMeta };
    qrisExpiry?.schedule(updatedTx, messageMeta);
  });

  bot.action('u:wd', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const uid = String(ctx.from.id);
    pendingInput.delete(uid);
    const u = store.getUser(uid);
    const s = store.getSettings();

    const text = [
      `<b>💸 DETAIL PENARIKAN • ${config.WATERMARK}</b>`,
      `Saldo Aktif: <b>Rp${Number(u.balance || 0).toLocaleString('id-ID')}</b>`,
      `Saldo Tertahan: <b>Rp${Number(u.lockedBalance || 0).toLocaleString('id-ID')}</b>`,
      `Min WD: <b>Rp${Number(s.MIN_WD).toLocaleString('id-ID')}</b> • Fee: <b>Rp${Number(s.WD_FEE_FLAT).toLocaleString('id-ID')}</b>`,
      `Pilih bank / e-wallet di bawah:`
    ].join('\n');

    const kb = wdMethodKeyboard();
    return renderScreen(ctx, { photo: thumb, text, keyboardRows: kb.reply_markup.inline_keyboard });
  });

  bot.action(/^wd_method:([A-Z0-9]+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const methodCode = ctx.match[1];
    const method = WD_METHODS.find((m) => m.code === methodCode);
    if (!method) return;

    const uid = String(ctx.from.id);
    pendingInput.set(uid, { mode: 'wd_dest', method: method.code });
    const s = store.getSettings();

    const text = [
      `<b>💸 PENARIKAN ${method.label} • ${config.WATERMARK}</b>`,
      `Fee: <b>Rp${Number(s.WD_FEE_FLAT).toLocaleString('id-ID')}</b> • Min: <b>Rp${Number(s.MIN_WD).toLocaleString('id-ID')}</b>`,
      `Pilih nominal cepat atau klik <b>Input Harga Manual</b>.`
    ].join('\n');

    const kb = wdAmountKeyboard(method.code);
    return renderScreen(ctx, { photo: thumb, text, keyboardRows: kb.reply_markup.inline_keyboard });
  });

  bot.action(/^wd_custom:([A-Z0-9]+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const methodCode = ctx.match[1];
    const uid = String(ctx.from.id);
    pendingInput.set(uid, { mode: 'wd_amount', method: methodCode });
    return withChatAction(ctx, 'typing', () =>
      ctx.reply(`✍️ Ketik nominal penarikan untuk <b>${methodCode}</b> (contoh: <code>75000</code>):`, { parse_mode: 'HTML' })
    );
  });

  bot.action(/^wd_amt:([A-Z0-9]+):(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const methodCode = ctx.match[1];
    const amount = Number(ctx.match[2]);
    const uid = String(ctx.from.id);
    const prev = pendingInput.get(uid);
    pendingInput.set(uid, { mode: 'wd_dest', method: methodCode, amount, dest: prev?.dest || '' });

    const s = store.getSettings();
    const total = amount + Number(s.WD_FEE_FLAT || 0);
    const text = [
      `<b>💸 KONFIRMASI NOMINAL • ${config.WATERMARK}</b>`,
      `Metode: <b>${methodCode}</b>`,
      `Nominal: <b>Rp${amount.toLocaleString('id-ID')}</b>`,
      `Fee: Rp${Number(s.WD_FEE_FLAT).toLocaleString('id-ID')} • Total Potong: <b>Rp${total.toLocaleString('id-ID')}</b>`,
      `Kirim <b>nomor rekening / e-wallet</b> sekarang, atau klik Ajukan jika sudah tersimpan.`
    ].join('\n');

    const kb = wdConfirmKeyboard(methodCode, amount);
    return renderScreen(ctx, { photo: thumb, text, keyboardRows: kb.reply_markup.inline_keyboard });
  });

  bot.action(/^wd_submit:([A-Z0-9]+):(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const methodCode = ctx.match[1];
    const amount = Number(ctx.match[2]);
    const uid = String(ctx.from.id);
    const draft = pendingInput.get(uid);
    const destNum = (draft?.dest || '').trim();

    if (!destNum) {
      pendingInput.set(uid, { mode: 'wd_dest', method: methodCode, amount });
      return ctx.reply(`📲 Kirim dulu nomor tujuan <b>${methodCode}</b> (contoh: <code>081234567890</code>).`, { parse_mode: 'HTML' });
    }

    const s = store.getSettings();
    const res = await store.createWithdrawal(uid, amount, s.WD_FEE_FLAT, `${methodCode} ${destNum}`);
    pendingInput.delete(uid);
    if (res.error) return ctx.reply(`❌ ${res.error}`);

    for (const oid of config.OWNER_IDS || []) {
      await bot.telegram
        .sendMessage(oid, `💸 WD <code>${res.wd.wdId}</code> dari <code>${uid}</code>: Rp${amount.toLocaleString('id-ID')} → ${methodCode} ${destNum}`, { parse_mode: 'HTML' })
        .catch(() => {});
    }
    return ctx.reply(`✅ WD <code>${res.wd.wdId}</code> diajukan (${methodCode} ${destNum}).`, { parse_mode: 'HTML' });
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
      qrisExpiry?.clear(orderId);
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
      const nowIso = new Date().toISOString();
      const expiresAt = Date.now() + 5 * 60 * 1000;
      const tx = await store.createTransaction({ orderId, userId: uid, source: 'bot', amount, fee, netAmount, status: 'pending', qrUrl, createdAt: nowIso, expiresAt });
      const { messageMeta } = await sendQrisInvoiceCard(ctx, { config, orderId, amount, fee, netAmount, qrUrl, expiresAt });
      const updatedTx = await store.updateTransaction(orderId, { messageMeta }) || { ...tx, messageMeta };
      qrisExpiry?.schedule(updatedTx, messageMeta);
      return;
    }

    if (state.mode === 'wd_amount') {
      const amount = Number(text.replace(/[^\d]/g, ''));
      if (!amount || amount < s.MIN_WD) {
        return ctx.reply(`Nominal minimal WD Rp${Number(s.MIN_WD).toLocaleString('id-ID')}.`);
      }
      pendingInput.set(uid, { ...state, mode: 'wd_dest', amount });
      return ctx.reply(
        `📲 Nominal <b>Rp${amount.toLocaleString('id-ID')}</b> dicatat. Kirim nomor rekening / e-wallet <b>${state.method}</b>:`,
        { parse_mode: 'HTML' }
      );
    }

    if (state.mode === 'wd_dest') {
      const destNum = text.replace(/\s+/g, ' ').trim();
      if (destNum.length < 5) return ctx.reply('Nomor tujuan tidak valid.');
      const amount = state.amount;
      pendingInput.set(uid, { ...state, dest: destNum });
      if (!amount) {
        return ctx.reply(`✅ Tujuan <code>${state.method} ${destNum}</code> disimpan. Pilih nominal di menu WD.`, { parse_mode: 'HTML' });
      }
      return ctx.reply(
        `💸 Siap diajukan: <b>${state.method} ${destNum}</b> • <b>Rp${amount.toLocaleString('id-ID')}</b>`,
        { parse_mode: 'HTML', ...wdConfirmKeyboard(state.method, amount) }
      );
    }

    if (state.mode === 'webhook') {
      const url = text === '-' ? '' : text;
      await store.setUserWebhook(uid, url);
      return ctx.reply(url ? `✅ Webhook: <code>${url}</code>` : '✅ Webhook dihapus.', { parse_mode: 'HTML' });
    }
  });
}

module.exports = { registerUserFeatures };
