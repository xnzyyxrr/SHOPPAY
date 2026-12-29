const crypto = require('crypto');
const { chargeQris, getTransactionStatus, cancelTransaction } = require('../../services/midtrans');
const { formatRemaining } = require('../../services/qrisExpiry');
const {
  WD_METHODS, qrisActionKeyboard, historyMenuKeyboard, apiMenuKeyboard,
  wdMethodKeyboard, wdAmountKeyboard, wdConfirmKeyboard
} = require('../../keyboards/menus');
const { renderScreen, withChatAction } = require('../../utils/ui');
const { sendHomeCard } = require('./onboarding');

function parseRupiah(raw) {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

function registerUserFeatures(bot, { store, config, qrisExpiry }) {
  const pendingInput = new Map();
  const inFlightOrders = new Set();
  const thumb = config.THUMBNAIL_URL || null;

  bot.action('u:home', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const uid = String(ctx.from.id);
    pendingInput.delete(uid);
    ctx.state.settings = store.getSettings();
    const u = await store.getOrCreateUser(uid, { username: ctx.from.username || '', firstName: ctx.from.first_name || '' });
    return withChatAction(ctx, 'typing', () => sendHomeCard(ctx, u, config, true));
  });

  bot.action('u:profile', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const u = store.getUser(ctx.from.id);
    const displayName = ctx.from.first_name || u?.firstName || '-';
    const username = ctx.from.username ? `@${ctx.from.username}` : (u?.username ? `@${u.username}` : '-');
    const text = [
      `<b>PROFILE</b>`,
      `DISPLAYNAME: <b>${displayName}</b>`,
      `USERNAME: <code>${username}</code>`,
      `USERID: <code>${u.id}</code>`,
      `SALDO: <b>Rp${Number(u.balance || 0).toLocaleString('id-ID')}</b>`,
      `SALDO PENDING: <b>Rp${Number(u.lockedBalance || 0).toLocaleString('id-ID')}</b>`
    ].join('\n');
    return withChatAction(ctx, 'typing', () => renderScreen(ctx, { photo: thumb, text, backTo: 'u:home' }));
  });

  bot.action('u:api', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const u = store.getUser(ctx.from.id);
    const endpoint = config.BASE_URL ? `${config.BASE_URL}/api/v1/qris/create` : 'Belum diatur';
    const text = [`<b>APIKEY</b>`, `KEY: <code>${u.api?.key || '-'}</code>`, `WEBHOOK: <code>${u.api?.webhookUrl || '-'}</code>`, `ENDPOINT: <code>${endpoint}</code>`].join('\n');
    const kb = apiMenuKeyboard();
    return withChatAction(ctx, 'typing', () => renderScreen(ctx, { photo: thumb, text, keyboardRows: kb.reply_markup.inline_keyboard }));
  });

  bot.action('u:api_gen', async (ctx) => {
    const key = await store.generateApiKey(ctx.from.id);
    await ctx.answerCbQuery('API Key dibuat').catch(() => {});
    return withChatAction(ctx, 'typing', () => ctx.reply(`KEY: <code>${key}</code>`, { parse_mode: 'HTML' }));
  });

  bot.action('u:api_rev', async (ctx) => {
    await store.revokeApiKey(ctx.from.id);
    await ctx.answerCbQuery('API Key dihapus').catch(() => {});
    return withChatAction(ctx, 'typing', () => ctx.reply('KEY dihapus.'));
  });

  bot.action('u:api_wh', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    pendingInput.set(String(ctx.from.id), { step: 'webhook' });
    return withChatAction(ctx, 'typing', () => ctx.reply('Kirim URL Webhook HTTPS (atau <code>-</code> untuk hapus):', { parse_mode: 'HTML' }));
  });

  bot.action('u:wd', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const uid = String(ctx.from.id);
    pendingInput.delete(uid);
    const u = store.getUser(uid);
    const s = store.getSettings();
    const text = [
      `<b>INFO PENARIKAN</b>`,
      `SALDO: <b>Rp${Number(u.balance || 0).toLocaleString('id-ID')}</b>`,
      `SALDO PENDING: <b>Rp${Number(u.lockedBalance || 0).toLocaleString('id-ID')}</b>`,
      ``,
      `Notes :`,
      `penarikan tanpa minimal, penarikan kena fee Rp${Number(s.WD_FEE_FLAT || 0).toLocaleString('id-ID')},`,
      `Pilih bank/ewallet di bawah ini:`
    ].join('\n');
    const kb = wdMethodKeyboard();
    return withChatAction(ctx, 'typing', () => renderScreen(ctx, { photo: thumb, text, keyboardRows: kb.reply_markup.inline_keyboard }));
  });

  bot.action(/^wd_method:([A-Z0-9]+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const code = ctx.match[1];
    if (!WD_METHODS.some((m) => m.code === code)) return;
    const s = store.getSettings();
    pendingInput.set(String(ctx.from.id), { step: 'amount', method: code });
    const text = [`<b>PENARIKAN ${code}</b>`, `FEE Rp${Number(s.WD_FEE_FLAT || 0).toLocaleString('id-ID')}`, ``, `pilih nominal/ketik dengan format contoh: 1.000`].join('\n');
    const kb = wdAmountKeyboard(code);
    return withChatAction(ctx, 'typing', () => renderScreen(ctx, { photo: thumb, text, keyboardRows: kb.reply_markup.inline_keyboard }));
  });

  bot.action(/^wd_custom:([A-Z0-9]+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const code = ctx.match[1];
    pendingInput.set(String(ctx.from.id), { step: 'amount', method: code });
    return withChatAction(ctx, 'typing', () => ctx.reply(`Ketik nominal penarikan ${code} (contoh: 1.000 atau 50000):`));
  });

  bot.action(/^wd_amt:([A-Z0-9]+):(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const code = ctx.match[1];
    const amount = Number(ctx.match[2]);
    pendingInput.set(String(ctx.from.id), { step: 'holder', method: code, amount });
    return withChatAction(ctx, 'typing', () => ctx.reply(`Atas nama apa ${code}? Wajib nama lengkap dan sesuai:`));
  });

  bot.action(/^wd_final:(ok|no)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const uid = String(ctx.from.id);
    const draft = pendingInput.get(uid);
    if (ctx.match[1] === 'no' || !draft) {
      pendingInput.delete(uid);
      return withChatAction(ctx, 'typing', () => ctx.reply('Penarikan dibatalkan.'));
    }
    const s = store.getSettings();
    const dest = `${draft.method} ${draft.dest} a/n ${draft.holder}`;
    const res = await store.createWithdrawal(uid, draft.amount, s.WD_FEE_FLAT, dest);
    pendingInput.delete(uid);
    if (res.error) return ctx.reply(`❌ ${res.error}`);
    for (const oid of config.OWNER_IDS || []) {
      await bot.telegram.sendMessage(oid, `💸 WD <code>${res.wd.wdId}</code> dari <code>${uid}</code>: Rp${Number(draft.amount).toLocaleString('id-ID')} → ${dest}`, { parse_mode: 'HTML' }).catch(() => {});
    }
    return withChatAction(ctx, 'typing', () => ctx.reply(`✅ Withdraw diajukan (ID: <code>${res.wd.wdId}</code>).`, { parse_mode: 'HTML' }));
  });

  bot.action('u:history', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const u = store.getUser(ctx.from.id);
    const muts = u?.mutations || [];
    const text = muts.length
      ? ['<b>RIWAYAT</b>', ...muts.slice(0, 10).map((m) => `• ${m.note || m.type}: Rp${Number(m.amount || 0).toLocaleString('id-ID')}`)].join('\n')
      : '<b>RIWAYAT</b>\npembelum ada transaksi';
    const kb = historyMenuKeyboard();
    return withChatAction(ctx, 'typing', () => renderScreen(ctx, { photo: thumb, text, keyboardRows: kb.reply_markup.inline_keyboard }));
  });

  bot.action('u:failed_tx', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const failed = store.listUserTransactions(ctx.from.id).filter((t) => ['failed', 'cancelled', 'expired', 'needs_review'].includes(t.status));
    const text = failed.length
      ? [
          '<b>TRANSAKSI GAGAL</b>',
          ...failed.slice(0, 10).map((t) => `• <code>${t.orderId}</code> • Rp${Number(t.amount || 0).toLocaleString('id-ID')} • <b>${t.status}</b>`)
        ].join('\n')
      : '<b>TRANSAKSI GAGAL</b>\nTidak ada transaksi gagal.';
    return withChatAction(ctx, 'typing', () => renderScreen(ctx, { photo: thumb, text, backTo: 'u:history' }));
  });

  bot.action('u:help', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const s = store.getSettings();
    return withChatAction(ctx, 'typing', () => renderScreen(ctx, { photo: thumb, text: `<b>BANTUAN</b>\nHubungi: ${s.SUPPORT_CONTACT}`, backTo: 'u:home' }));
  });

  bot.action('u:about', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return withChatAction(ctx, 'typing', () => renderScreen(ctx, { photo: thumb, text: `<b>ABOUT</b>\n${config.BRAND_NAME} (${config.WATERMARK}) — Gateway QRIS, saldo ledger, API Key, & penarikan dana.`, backTo: 'u:home' }));
  });

  bot.action('u:guide', async (ctx) => {
    const popupText = [
      `TUTORIAL ${config.BRAND_NAME}`,
      `1. Buat QRIS (<5 mnt)`,
      `2. Profile & Riwayat (+Gagal)`,
      `3. API Key -> Set Webhook`,
      `4. WD: metode->nominal->nama->no`
    ].join('\n');
    return ctx.answerCbQuery(popupText, { show_alert: true }).catch(() => {});
  });

  bot.action('u:qris', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const s = store.getSettings();
    pendingInput.set(String(ctx.from.id), { step: 'qris' });
    return withChatAction(ctx, 'typing', () => renderScreen(ctx, { photo: thumb, text: `<b>BUAT QRIS</b>\nKetik nominal (min. Rp${Number(s.MIN_TOPUP || 0).toLocaleString('id-ID')}, contoh: 10.000):`, backTo: 'u:home' }));
  });

  bot.action(/^qris_check:(.+)$/, async (ctx) => {
    const orderId = ctx.match[1];
    if (inFlightOrders.has(orderId)) return ctx.answerCbQuery('Sedang diproses...');
    inFlightOrders.add(orderId);
    try {
      const tx = store.getTransaction(orderId);
      if (!tx || tx.userId !== String(ctx.from.id)) return ctx.answerCbQuery('Tidak ditemukan.', { show_alert: true });
      const r = await getTransactionStatus({ serverKey: config.MIDTRANS.SERVER_KEY, isSandbox: config.MIDTRANS.IS_SANDBOX, orderId });
      return ctx.answerCbQuery(`Status: ${r.data?.transaction_status || tx.status}`, { show_alert: true });
    } finally { inFlightOrders.delete(orderId); }
  });

  bot.action(/^qris_cancel:(.+)$/, async (ctx) => {
    const orderId = ctx.match[1];
    if (inFlightOrders.has(orderId)) return ctx.answerCbQuery('Sedang diproses...');
    inFlightOrders.add(orderId);
    try {
      const tx = store.getTransaction(orderId);
      if (!tx || tx.userId !== String(ctx.from.id)) return ctx.answerCbQuery('Tidak ditemukan.', { show_alert: true });
      if (tx.status !== 'pending') return ctx.answerCbQuery(`Status: ${tx.status}`, { show_alert: true });
      await cancelTransaction({ serverKey: config.MIDTRANS.SERVER_KEY, isSandbox: config.MIDTRANS.IS_SANDBOX, orderId }).catch(() => {});
      const changed = await store.transitionStatusIf(orderId, 'pending', 'cancelled', { cancelledAt: new Date().toISOString() });
      if (!changed) return ctx.answerCbQuery('Status sudah berubah.', { show_alert: true });
      qrisExpiry?.clear(orderId);
      await ctx.answerCbQuery('Dibatalkan.').catch(() => {});
      const txt = `❌ QRIS DIBATALKAN • Order: <code>${orderId}</code>`;
      return ctx.editMessageCaption(txt, { parse_mode: 'HTML' }).catch(() => ctx.editMessageText(txt, { parse_mode: 'HTML' }).catch(() => {}));
    } finally { inFlightOrders.delete(orderId); }
  });

  bot.on('text', async (ctx, next) => {
    const uid = String(ctx.from.id);
    const draft = pendingInput.get(uid);
    if (!draft) return next();
    const raw = (ctx.message.text || '').trim();
    const s = store.getSettings();

    if (draft.step === 'webhook') {
      pendingInput.delete(uid);
      const url = raw === '-' ? '' : raw;
      await store.setUserWebhook(uid, url);
      return withChatAction(ctx, 'typing', () => ctx.reply(url ? `WEBHOOK: <code>${url}</code>` : 'WEBHOOK dihapus.', { parse_mode: 'HTML' }));
    }

    if (draft.step === 'qris') {
      pendingInput.delete(uid);
      const amount = parseRupiah(raw);
      if (!amount || amount < Number(s.MIN_TOPUP || 0)) return ctx.reply('Nominal tidak valid.');
      const orderId = `SP-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const fee = Math.round(Number(s.TOPUP_FEE_FLAT || 0) + (amount * Number(s.TOPUP_FEE_PERCENT || 0)) / 100);
      const netAmount = Math.max(0, amount - fee);
      const r = await withChatAction(ctx, 'typing', () => chargeQris({ serverKey: config.MIDTRANS.SERVER_KEY, isSandbox: config.MIDTRANS.IS_SANDBOX, orderId, amount, customerName: ctx.from.first_name || 'User', email: config.MIDTRANS.DEFAULT_EMAIL }));
      if (!r.ok) return ctx.reply(`Gagal QRIS: ${r.data?.status_message || 'Error'}`);
      const qrUrl = (r.data.actions || []).find((a) => a.name === 'generate-qr-code')?.url || null;
      const expiresAt = Date.now() + 5 * 60 * 1000;
      const caption = [`🧾 TAGIHAN QRIS • ${config.WATERMARK}`, `Order ID: <code>${orderId}</code>`, `Nominal: Rp${amount.toLocaleString('id-ID')}`, `Sisa Waktu: <b>${formatRemaining(expiresAt - Date.now())}</b>`].join('\n');
      const sent = qrUrl ? await ctx.replyWithPhoto(qrUrl, { caption, parse_mode: 'HTML', ...qrisActionKeyboard(orderId) }).catch(() => ctx.reply(caption, { parse_mode: 'HTML', ...qrisActionKeyboard(orderId) })) : await ctx.reply(caption, { parse_mode: 'HTML', ...qrisActionKeyboard(orderId) });
      const messageMeta = { chatId: sent?.chat?.id, messageId: sent?.message_id, hasPhoto: Boolean(sent?.photo && sent.photo.length) };
      const tx = await store.createTransaction({ orderId, userId: uid, source: 'bot', amount, fee, netAmount, status: 'pending', qrUrl, createdAt: new Date().toISOString(), expiresAt, messageMeta });
      qrisExpiry?.schedule(tx, messageMeta);
      return;
    }

    if (draft.step === 'amount') {
      const amount = parseRupiah(raw);
      if (!amount || amount <= 0) return ctx.reply('Format nominal salah. Contoh: 1.000');
      pendingInput.set(uid, { ...draft, step: 'holder', amount });
      return withChatAction(ctx, 'typing', () => ctx.reply(`Atas nama apa ${draft.method}? Wajib nama lengkap dan sesuai:`));
    }

    if (draft.step === 'holder') {
      if (raw.length < 2) return ctx.reply('Nama lengkap wajib diisi.');
      pendingInput.set(uid, { ...draft, step: 'dest', holder: raw });
      return withChatAction(ctx, 'typing', () => ctx.reply(`Kirim nomor tujuan ${draft.method}:`));
    }

    if (draft.step === 'dest') {
      if (raw.length < 4) return ctx.reply('Nomor tujuan tidak valid.');
      const updated = { ...draft, step: 'confirm', dest: raw };
      pendingInput.set(uid, updated);
      const total = Number(updated.amount) + Number(s.WD_FEE_FLAT || 0);
      const info = [`<b>KONFIRMASI WITHDRAW</b>`, `Metode: <b>${updated.method}</b>`, `Atas Nama: <b>${updated.holder}</b>`, `Nomor Tujuan: <code>${updated.dest}</code>`, `Nominal: <b>Rp${Number(updated.amount).toLocaleString('id-ID')}</b>`, `Fee: <b>Rp${Number(s.WD_FEE_FLAT || 0).toLocaleString('id-ID')}</b>`, `Total Potong: <b>Rp${total.toLocaleString('id-ID')}</b>`].join('\n');
      return withChatAction(ctx, 'typing', () => ctx.reply(info, { parse_mode: 'HTML', ...wdConfirmKeyboard() }));
    }
  });
}

module.exports = { registerUserFeatures };
