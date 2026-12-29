async function withChatAction(ctx, action, taskFn, intervalMs = 4000) {
  const sendAction = () => ctx.sendChatAction(action).catch(() => {});
  await sendAction();
  const timer = setInterval(sendAction, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    return await taskFn();
  } finally {
    clearInterval(timer);
  }
}

async function renderScreen(ctx, {
  text,
  keyboardRows = [],
  photo = null,
  mode = 'edit',
  backTo = null,
  nextTo = null,
  parseMode = 'HTML'
}) {
  const rows = keyboardRows.map((r) => [...r]);
  const navRow = [];
  if (backTo) navRow.push({ text: '⬅️ Back', callback_data: backTo });
  if (nextTo) navRow.push({ text: 'Lanjut ➡️', callback_data: nextTo });
  if (navRow.length) rows.push(navRow);

  const replyMarkup = rows.length ? { inline_keyboard: rows } : undefined;
  const msg = ctx.callbackQuery?.message;

  if (mode === 'edit' && msg) {
    const hasPhoto = Boolean(msg.photo && msg.photo.length);
    try {
      if (photo && hasPhoto) {
        return await ctx.editMessageMedia(
          { type: 'photo', media: photo, caption: text, parse_mode: parseMode },
          { reply_markup: replyMarkup }
        );
      }
      if (hasPhoto) {
        return await ctx.editMessageCaption(text, { parse_mode: parseMode, reply_markup: replyMarkup });
      }
      return await ctx.editMessageText(text, {
        parse_mode: parseMode,
        reply_markup: replyMarkup,
        disable_web_page_preview: true
      });
    } catch (err) {
      if ((err?.description || '').includes('message is not modified')) return;
    }
  }

  if (photo) {
    return ctx.replyWithPhoto(photo, { caption: text, parse_mode: parseMode, reply_markup: replyMarkup }).catch(() =>
      ctx.reply(text, { parse_mode: parseMode, reply_markup: replyMarkup, disable_web_page_preview: true })
    );
  }
  return ctx.reply(text, { parse_mode: parseMode, reply_markup: replyMarkup, disable_web_page_preview: true });
}

class NavHistory {
  constructor(maxDepth = 10) {
    this.maxDepth = maxDepth;
    this.map = new Map();
  }
  push(userId, route) {
    const id = String(userId);
    const stack = this.map.get(id) || [];
    if (stack[stack.length - 1] !== route) {
      stack.push(route);
      if (stack.length > this.maxDepth) stack.shift();
      this.map.set(id, stack);
    }
  }
}

module.exports = { withChatAction, renderScreen, NavHistory };
