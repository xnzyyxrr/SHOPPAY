const { Markup } = require('telegraf');
const { ownerMenu } = require('../../keyboards/menus');
const { isOwnerId } = require('../user/onboarding');
const { renderScreen, withChatAction } = require('../../utils/ui');

function registerOwnerPanel(bot, { store, config, notifier }) {
  const pendingOwner = new Map();
  const thumb = config.THUMBNAIL_URL || null;

  const onlyOwner = (ctx, next) => {
    if (!isOwnerId(ctx.from?.id, config)) {
      if (ctx.callbackQuery) ctx.answerCbQuery('Akses ditolak.', { show_alert: true }).catch(() => {});
      return;
    }
    return next();
  };

  const renderDash = async (ctx, mode = 'edit') => {
    const users = store.listUsers();
    const txs = store.listTransactions();
    const wds = store.listWithdrawals();
    const s = store.getSettings();
    const settledVol = txs.filter((t) => t.status === 'settled').reduce((a, b) => a + Number(b.amount || 0), 0);
    const failedCount = txs.filter((t) => ['failed', 'cancelled', 'expired', 'needs_review'].includes(t.status)).length;
    const wdPending = wds.filter((w) => w.status === 'pending').length;

    const text = [
      `<b>PROFILE</b>`,
      `USERID: <code>${ctx.from.id}</code>`,
      `DISPLAYNAME: <b>${ctx.from.first_name || '-'}</b>`,
      `USERNAME: <code>${ctx.from.username ? `@${ctx.from.username}` : '-'}</code>`,
      `CEK USERS: <b>${users.length}</b>`,
      `CEK TRANSAKSI: <b>${txs.length}</b> (Settled: <b>Rp${settledVol.toLocaleString('id-ID')}</b>)`,
      `WITHDRAW PENDING: <b>${wdPending}</b>`,
      `CEK TRANSAKSI GAGAL: <b>${failedCount}</b>`,
      `FEE WITHDRAW: <b>Rp${Number(s.WD_FEE_FLAT || 0).toLocaleString('id-ID')}</b>`,
      `STATUS MAINTENANCE: <b>${s.MAINTENANCE ? 'ON' : 'OFF'}</b>`
    ].join('\n');

    const kb = ownerMenu();
    return withChatAction(ctx, 'typing', () => renderScreen(ctx, { photo: thumb, text, keyboardRows: kb.reply_markup.inline_keyboard, mode }));
  };

  bot.command('owner', onlyOwner, (ctx) => { pendingOwner.delete(String(ctx.from.id)); return renderDash(ctx, 'reply'); });
  bot.action('o:dash', onlyOwner, async (ctx) => { await ctx.answerCbQuery().catch(() => {}); pendingOwner.delete(String(ctx.from.id)); return renderDash(ctx, 'edit'); });

  bot.action('o:wd', onlyOwner, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const pending = store.listWithdrawals().filter((w) => w.status === 'pending').slice(0, 5);
    if (!pending.length) return withChatAction(ctx, 'typing', () => ctx.reply('Tidak ada antrean withdraw pending.'));
    for (const w of pending) {
      await ctx.reply(`💸 <code>${w.wdId}</code> | <code>${w.userId}</code>\nRp${Number(w.amount).toLocaleString('id-ID')} → ${w.destination}`, {
        parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('✅ Approve', `wd_ok:${w.wdId}`), Markup.button.callback('❌ Reject', `wd_no:${w.wdId}`)]])
      });
    }
  });

  bot.action(/^wd_(ok|no):(.+)$/, onlyOwner, async (ctx) => {
    const decision = ctx.match[1] === 'ok' ? 'approve' : 'reject';
    const wdId = ctx.match[2];
    const res = await store.decideWithdrawal(wdId, decision, '', ctx.from.id);
    if (res.error) return ctx.answerCbQuery(res.error, { show_alert: true });
    await ctx.answerCbQuery(`WD ${decision}`).catch(() => {});
    if (res.wd.status === 'approved') {
      const u = store.getUser(res.wd.userId);
      notifier?.notifyWithdrawSuccess({ wdId, displayName: u?.firstName || u?.username || 'Pengguna', amount: res.wd.amount, destination: res.wd.destination });
    }
    await bot.telegram.sendMessage(res.wd.userId, `💸 WD <code>${wdId}</code>: <b>${res.wd.status}</b>`, { parse_mode: 'HTML' }).catch(() => {});
    return ctx.editMessageText(`✅ WD <code>${wdId}</code> → <b>${res.wd.status}</b>`, { parse_mode: 'HTML' }).catch(() => {});
  });

  bot.action('o:review', onlyOwner, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const items = store.listTransactions().filter((t) => ['failed', 'cancelled', 'expired', 'needs_review'].includes(t.status)).slice(0, 8);
    if (!items.length) return withChatAction(ctx, 'typing', () => ctx.reply('Tidak ada transaksi gagal / needs_review.'));
    for (const t of items) {
      const rows = t.status === 'needs_review' ? [[Markup.button.callback('💰 Kreditkan Saldo', `rev_credit:${t.orderId}`)]] : [];
      await ctx.reply(`⚠️ <code>${t.orderId}</code> | <code>${t.userId}</code>\nStatus: <b>${t.status}</b> • Rp${Number(t.amount).toLocaleString('id-ID')}`, { parse_mode: 'HTML', ...(rows.length ? Markup.inlineKeyboard(rows) : {}) });
    }
  });

  bot.action(/^rev_credit:(.+)$/, onlyOwner, async (ctx) => {
    const orderId = ctx.match[1];
    const tx = store.getTransaction(orderId);
    if (!tx || tx.status !== 'needs_review') return ctx.answerCbQuery('Sudah diproses.', { show_alert: true });
    await store.transitionStatusIf(orderId, 'needs_review', 'settled', { resolvedBy: ctx.from.id });
    await store.creditBalance(tx.userId, tx.netAmount, { orderId, type: 'review_credit', note: 'Rekonsiliasi Owner' });
    await ctx.answerCbQuery('Dikreditkan.').catch(() => {});
    return ctx.editMessageText(`✅ <code>${orderId}</code> dikreditkan.`, { parse_mode: 'HTML' }).catch(() => {});
  });

  bot.action('o:users', onlyOwner, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const lines = store.listUsers().slice(0, 15).map((u) => `• <code>${u.id}</code> | Rp${Number(u.balance || 0).toLocaleString('id-ID')} | ${u.frozen ? '❄️' : '✅'}`);
    return withChatAction(ctx, 'typing', () => ctx.reply('<b>CEK USERS</b>\n' + (lines.join('\n') || 'Kosong'), { parse_mode: 'HTML' }));
  });

  bot.action('o:cfg', onlyOwner, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const s = store.getSettings();
    return withChatAction(ctx, 'typing', () => ctx.reply(`⚙️ <b>SET FEE / LIMIT</b>\nFee WD: Rp${Number(s.WD_FEE_FLAT || 0).toLocaleString('id-ID')}\nMin Topup: Rp${Number(s.MIN_TOPUP || 0).toLocaleString('id-ID')}\nMax Topup: Rp${Number(s.MAX_TOPUP || 0).toLocaleString('id-ID')}\nUbah Fee WD: <code>/setfee 2500</code>`, { parse_mode: 'HTML' }));
  });

  bot.command('setfee', onlyOwner, async (ctx) => {
    const fee = Number((ctx.message.text.split(' ')[1] || '').replace(/[^\d]/g, ''));
    if (!Number.isFinite(fee)) return ctx.reply('Contoh: /setfee 2500');
    await store.updateSettings({ WD_FEE_FLAT: fee }, ctx.from.id);
    return ctx.reply(`✅ Fee WD diperbarui ke Rp${fee.toLocaleString('id-ID')}`);
  });

  bot.action('o:maint', onlyOwner, async (ctx) => {
    const cur = store.getSettings().MAINTENANCE;
    await store.updateSettings({ MAINTENANCE: !cur }, ctx.from.id);
    await ctx.answerCbQuery(`Maintenance: ${!cur ? 'ON' : 'OFF'}`, { show_alert: true }).catch(() => {});
    return renderDash(ctx, 'edit');
  });

  bot.action('o:broadcast', onlyOwner, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    pendingOwner.set(String(ctx.from.id), { mode: 'broadcast' });
    return withChatAction(ctx, 'typing', () => ctx.reply('📢 Kirim pesan <b>BROADCAST</b> (ketik <code>batal</code> untuk membatalkan):', { parse_mode: 'HTML' }));
  });

  bot.on('text', async (ctx, next) => {
    const uid = String(ctx.from?.id || '');
    const state = pendingOwner.get(uid);
    if (!state || !isOwnerId(uid, config)) return next();
    const text = (ctx.message.text || '').trim();
    pendingOwner.delete(uid);

    if (state.mode === 'broadcast') {
      if (!text || text.toLowerCase() === 'batal') return ctx.reply('❌ Broadcast dibatalkan.');
      const users = store.listUsers();
      const payload = `<b>INFORMATION</b>\n\n${text}\n\n<i>${config.WATERMARK}</i>`;
      const replyMarkup = config.SALURAN_URL ? { inline_keyboard: [[{ text: 'SALURAN', url: config.SALURAN_URL }]] } : undefined;
      await withChatAction(ctx, 'typing', () => ctx.reply(`⏳ Mengirim broadcast ke <b>${users.length}</b> users...`, { parse_mode: 'HTML' }));
      let ok = 0; let fail = 0;
      for (const u of users) {
        try { await bot.telegram.sendMessage(u.id, payload, { parse_mode: 'HTML', disable_web_page_preview: true, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) }); ok += 1; }
        catch { fail += 1; }
        await new Promise((r) => setTimeout(r, 80));
      }
      return ctx.reply(`✅ <b>BROADCAST SELESAI</b>\nBerhasil: <b>${ok}</b>\nGagal: <b>${fail}</b>\nTotal Users: <b>${users.length}</b>`, { parse_mode: 'HTML' });
    }
  });
}

module.exports = { registerOwnerPanel };
