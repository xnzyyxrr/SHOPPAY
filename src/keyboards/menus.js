const { Markup } = require('telegraf');

function contactKeyboard() {
  return Markup.keyboard([[Markup.button.contactRequest('📱 Kirim Kontak Asli (Wajib 1/2)')]]).oneTime().resize();
}

function locationKeyboard() {
  return Markup.keyboard([[Markup.button.locationRequest('📍 Kirim Lokasi Realtime (Wajib 2/2)')]]).oneTime().resize();
}

function userMainMenu(isOwner, brand = 'SHOPPAY') {
  const rows = [
    [Markup.button.callback('🧾 Buat QRIS', 'u:qris'), Markup.button.callback('💰 Profil & Saldo', 'u:profile')],
    [Markup.button.callback('🔑 API Key', 'u:api'), Markup.button.callback('💸 Withdraw', 'u:wd')],
    [Markup.button.callback('📜 Riwayat', 'u:history'), Markup.button.callback('❓ Bantuan', 'u:help')],
    [Markup.button.callback(`ℹ️ About ${brand}`, 'u:about'), Markup.button.callback('📖 Cara Pakai', 'u:guide')]
  ];
  if (isOwner) rows.push([Markup.button.callback('👑 Panel Owner', 'o:dash')]);
  return Markup.inlineKeyboard(rows);
}

function qrisActionKeyboard(orderId) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔄 Cek Status', `qris_check:${orderId}`)],
    [Markup.button.callback('❌ Batalkan Pembayaran', `qris_cancel:${orderId}`)]
  ]);
}

function ownerMenu() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📊 Stats', 'o:dash'), Markup.button.callback('💸 Antrean WD', 'o:wd')],
    [Markup.button.callback('⚠️ Needs Review', 'o:review'), Markup.button.callback('👥 Users', 'o:users')],
    [Markup.button.callback('⚙️ Fee & Limit', 'o:cfg'), Markup.button.callback('🛠️ Maintenance', 'o:maint')],
    [Markup.button.callback('🏠 Menu User', 'u:home')]
  ]);
}

module.exports = { contactKeyboard, locationKeyboard, userMainMenu, qrisActionKeyboard, ownerMenu };
