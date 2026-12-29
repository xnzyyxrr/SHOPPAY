const { Markup } = require('telegraf');

const WD_METHODS = [
  { code: 'DANA', label: 'DANA' },
  { code: 'BRI', label: 'BRI' },
  { code: 'GOPAY', label: 'GOPAY' },
  { code: 'BNI', label: 'BNI' },
  { code: 'OVO', label: 'OVO' },
  { code: 'BCA', label: 'BCA' },
  { code: 'SHOPEEPAY', label: 'SHOPEEPAY' },
  { code: 'SEABANK', label: 'SEABANK' },
  { code: 'MANDIRI', label: 'MANDIRI' }
];

function regStartKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('✅ REGISTRASI', 'reg:start'), Markup.button.callback('❌ Batalkan REGISTRASI', 'reg:cancel')]
  ]);
}
function contactKeyboard() { return Markup.keyboard([[Markup.button.contactRequest('📱 Kirim Kontak')]]).oneTime().resize(); }
function locationKeyboard() { return Markup.keyboard([[Markup.button.locationRequest('📍 Kirim Lokasi')]]).oneTime().resize(); }

function userMainMenu(isOwner) {
  const rows = [
    [Markup.button.callback('Buat QRIS', 'u:qris'), Markup.button.callback('Profile', 'u:profile')],
    [Markup.button.callback('API Key', 'u:api'), Markup.button.callback('Withdraw', 'u:wd')],
    [Markup.button.callback('Riwayat', 'u:history'), Markup.button.callback('Bantuan', 'u:help')],
    [Markup.button.callback('About', 'u:about'), Markup.button.callback('Tutorial', 'u:guide')]
  ];
  if (isOwner) rows.push([Markup.button.callback('👑 Panel Owner', 'o:dash')]);
  return Markup.inlineKeyboard(rows);
}

function historyMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('Transaksi Gagal', 'u:failed_tx')],
    [Markup.button.callback('Back', 'u:home')]
  ]);
}

function apiMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('GetKey', 'u:api_gen'), Markup.button.callback('Delete', 'u:api_rev')],
    [Markup.button.callback('Set Webhook', 'u:api_wh')],
    [Markup.button.callback('Back', 'u:home')]
  ]);
}

function wdMethodKeyboard() {
  const rows = [];
  for (let i = 0; i < WD_METHODS.length; i += 2) {
    rows.push(WD_METHODS.slice(i, i + 2).map((m) => Markup.button.callback(m.label, `wd_method:${m.code}`)));
  }
  rows.push([Markup.button.callback('Back', 'u:home')]);
  return Markup.inlineKeyboard(rows);
}

function wdAmountKeyboard(methodCode) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('Rp10.000', `wd_amt:${methodCode}:10000`), Markup.button.callback('Rp25.000', `wd_amt:${methodCode}:25000`)],
    [Markup.button.callback('Rp30.000', `wd_amt:${methodCode}:30000`), Markup.button.callback('Rp50.000', `wd_amt:${methodCode}:50000`)],
    [Markup.button.callback('Rp100.000', `wd_amt:${methodCode}:100000`), Markup.button.callback('KetikNominal', `wd_custom:${methodCode}`)],
    [Markup.button.callback('Back', 'u:wd')]
  ]);
}

function wdConfirmKeyboard() {
  return Markup.inlineKeyboard([[Markup.button.callback('Withdraw', 'wd_final:ok'), Markup.button.callback('Batalkan', 'wd_final:no')]]);
}

function qrisActionKeyboard(orderId) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔄 Cek Status', `qris_check:${orderId}`)],
    [Markup.button.callback('❌ Batalkan Pembayaran', `qris_cancel:${orderId}`)]
  ]);
}

function ownerMenu() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('STATS', 'o:dash'), Markup.button.callback('ANTRIAN WITHDRAW', 'o:wd')],
    [Markup.button.callback('CEK TRANSAKSI GAGAL', 'o:review')],
    [Markup.button.callback('CEK USERS', 'o:users')],
    [Markup.button.callback('SET FEE/LIMIT', 'o:cfg')],
    [Markup.button.callback('MAINTENANCE', 'o:maint')],
    [Markup.button.callback('BROADCAST', 'o:broadcast')],
    [Markup.button.callback('🏠 Menu User', 'u:home')]
  ]);
}

module.exports = {
  WD_METHODS, regStartKeyboard, contactKeyboard, locationKeyboard,
  userMainMenu, historyMenuKeyboard, apiMenuKeyboard,
  wdMethodKeyboard, wdAmountKeyboard, wdConfirmKeyboard,
  qrisActionKeyboard, ownerMenu
};
