const { Markup } = require('telegraf');
const { ownerMenu } = require('../../keyboards/menus');
const { isOwnerId } = require('../user/onboarding');

function registerOwnerPanel(bot, { store, config, notifier }) {
  const onlyOwner = (ctx, next) => {
    if (!isOwnerId(ctx.from?.id, config)) {
      if (ctx.callbackQuery) ctx.answerCbQuery('Akses ditolak.', { show_alert: true }).catch(() => {});
      return;
    }
    return next();
  };

  const renderDash = async (ctx) => {
    const users = store.listUsers();
    const txs = store.listTransactions();
    const wds = store.listWithdrawals();
    const settledVol = txs.filter((t) => t.status === 'settled').reduce((a, b) => a + b.amount, 0);
    const s = store.getSettings();
    const text = [
      `<b>👑 PANEL OWNER • ${config.WATERMARK}</b>`,
      `Users: <b>${users.length}</b> | Settled: <b>Rp${settledVol.toLocaleString('id-ID')}</b>`,
      `WD Pending: <b>${wds.filter((w) => w.status === 'pending').length}</b>`,
      `Needs Review: <b>${txs.filter((t) => t.status === 'needs_review').length}</b>`,
      `Maintenance: <b>${s.MAINTENANCE ? 'ON' : 'OFF'}</b> | Fee WD: Rp${Number(s.WD_FEE_FLAT).toLocaleString('id-ID')}`
    ].join('\n');
    return ctx.reply(text, { parse_mode: 'HTML', ...ownerMenu() });
  };

  bot.command('owner', onlyOwner, renderDash);
  bot.action('o:dash', onlyOwner, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return renderDash(ctx);
  });

  bot.action('o:wd', onlyOwner, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const pending = store.listWithdrawals().filter((w) => w.status === 'pending').slice(0, 5);
    if (!pending.length) return ctx.reply('Tidak ada WD pending.');
    for (const w of pending) {
      await ctx.reply(`💸 <code>${w.wdId}</code> | <code>${w.userId}</code>\nRp${w.amount.toLocaleString('id-ID')} → ${w.destination}`, {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([[Markup.button.callback('✅ Approve', `wd_ok:${w.wdId}`), Markup.button.callback('❌ Reject', `wd_no:${w.wdId}`)]])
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
    const items = store.listTransactions().filter((t) => t.status === 'needs_review').slice(0, 5);
    if (!items.length) return ctx.reply('Tidak ada needs_review.');
    for (const t of items) {
      await ctx.reply(`⚠️ <code>${t.orderId}</code> | <code>${t.userId}</code> | Rp${t.amount.toLocaleString('id-ID')}`, {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([[Markup.button.callback('💰 Kreditkan Saldo', `rev_credit:${t.orderId}`)]])
      });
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
    const lines = store.listUsers().slice(0, 10).map((u) => `• <code>${u.id}</code> | Rp${Number(u.balance).toLocaleString('id-ID')} | ${u.frozen ? '❄️' : '✅'}`);
    return ctx.reply('<b>👥 USERS</b>\n' + (lines.join('\n') || 'Kosong'), { parse_mode: 'HTML' });
  });

  bot.action('o:cfg', onlyOwner, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const s = store.getSettings();
    return ctx.reply(`⚙️ Fee WD: Rp${Number(s.WD_FEE_FLAT).toLocaleString('id-ID')} | Min Topup: Rp${Number(s.MIN_TOPUP).toLocaleString('id-ID')} | Min WD: Rp${Number(s.MIN_WD).toLocaleString('id-ID')}\nGunakan: <code>/setfee 2500</code>`, { parse_mode: 'HTML' });
  });

  bot.command('setfee', onlyOwner, async (ctx) => {
    const fee = Number((ctx.message.text.split(' ')[1] || '').replace(/[^\d]/g, ''));
    if (!Number.isFinite(fee)) return ctx.reply('Contoh: /setfee 2500');
    await store.updateSettings({ WD_FEE_FLAT: fee }, ctx.from.id);
    return ctx.reply(`✅ Fee WD: Rp${fee.toLocaleString('id-ID')}`);
  });

  bot.action('o:maint', onlyOwner, async (ctx) => {
    const cur = store.getSettings().MAINTENANCE;
    await store.updateSettings({ MAINTENANCE: !cur }, ctx.from.id);
    await ctx.answerCbQuery(`Maintenance: ${!cur ? 'ON' : 'OFF'}`).catch(() => {});
    return ctx.reply(`🛠️ Maintenance: <b>${!cur ? 'ON' : 'OFF'}</b>`, { parse_mode: 'HTML' });
  });
}

module.exports = { registerOwnerPanel };
