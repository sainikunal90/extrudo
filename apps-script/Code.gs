/**
 * Extrudo order API.
 *
 * Paste this into the "Extrudo Customers and Orders" sheet
 * (Extensions > Apps Script), then
 * Deploy > New deployment > Web app, with "Execute as: Me" and
 * "Who has access: Anyone".
 *
 * For every new order, the script emails NOTIFY_EMAIL (or, if that is
 * empty, the account the script runs as) with the order's details, and
 * emails the customer a confirmation. Run turnOnPaymentEmails once to also
 * email customers when you set an order's Payment status to Paid.
 *
 * It also runs the website's Shop: it reads the Shop, Settings and Prices
 * tabs of the "Extrudo Pricing Controls" sheet, and saves the pictures and
 * videos the website makes of each Shop model. With a Gemini API key in
 * Script properties (GEMINI_API_KEY), it also makes AI photos of each design
 * in real-looking scenes. Run testAiPhotos once to check the key.
 *
 * Customers who bought a Shop design can review it on its page once the order
 * is Shipped or Delivered. Reviews are kept in a Reviews tab this script adds
 * to the orders sheet (see the "Reviews" section below).
 *
 * The Photo Lamp page shows the last 10 paid orders with a lamp in them (see
 * lampOrdersPublic_). It never gets a customer's name, place or photo.
 *
 * Orders placed without a UPI reference wait as "Awaiting payment" until the
 * Extrudo Pay app on the owner's phone reports the payment (see the
 * "Extrudo Pay" section below). Run setUpPaymentApp once to get its key.
 *
 * After changing this file, publish it with Deploy > Manage deployments >
 * pencil icon > Version: New version > Deploy. That keeps the same web app
 * URL, so the website doesn't need changing.
 *
 * Every request must carry a Google sign-in token issued for
 * GOOGLE_CLIENT_ID. The script checks it with Google and uses the
 * email inside the token, never an email sent by the browser, so a
 * customer can only add rows for their own account and only read
 * their own orders. Customers can never read the sheet, edit rows
 * or see anyone else's data.
 */

const GOOGLE_CLIENT_ID = '25832412551-72g8a86kfgr6hinn3hoib1n0m2uo5sqa.apps.googleusercontent.com';

// The "Extrudo Customers and Orders" sheet. Works whether this script was
// opened from the sheet or created on its own.
const SHEET_ID = '1uoIu0P7Pr9cnLUezvWIyA_z7Tu9Ad-rkXWi9Zyeyex8';

// The Extrudo > STL files folder in Drive. Customers' model files are saved
// here, named with the order ID.
const STL_FOLDER_ID = '1ieWRQSamuGr_ICGRYGqwhFQ2A__bsJ17';
const MAX_FILE_BYTES = 100 * 1024 * 1024;   // 100 MB
const CHUNK_BYTES = 8 * 1024 * 1024;        // files arrive in 8 MB pieces

// The website's address. Customers' browsers send model files straight to
// Drive from this site, using an upload link this script creates.
const SITE_ORIGIN = 'https://extrudoindia.com';

// Where new-order emails go. Leave empty to use the account this script runs
// as. Gmail doesn't notify you about mail you send to yourself, so put a
// different address here if you want a phone notification.
const NOTIFY_EMAIL = 'sainikunal90@gmail.com';

// Customer and order emails go out from this address. It must be an alias of
// the account this script runs as, added in Gmail under Settings > Accounts >
// Send mail as. If it isn't, emails go out from the account itself.
const FROM_EMAIL = 'orders@extrudoindia.com';

const SITE_URL = SITE_ORIGIN + '/';

// The "Extrudo Pricing Controls" sheet, with the Prices, Shop and Settings tabs.
const PRICING_SHEET_ID = '1cWLCh_2Ead388qhd6jEJeEdk5E3iSkTQjY0CxOa3Rac';
// Extrudo > Shop pictures (each picture is viewable by anyone with its link)
// and Extrudo > Shop previews (private; sent to customers only while 3D spin is on).
const SHOP_PICTURES_FOLDER_ID = '1AB-Z0HlvIb3wQVJnpaXPziseJv9PRKxr';
const SHOP_PREVIEWS_FOLDER_ID = '16ELLyJyTMach9jkmEeKpQLb_wuLn-BEa';
const SHOP_CACHE_SECONDS = 60;              // sheet changes reach the website within a minute
const SHOP_READ_BYTES = 8 * 1024 * 1024;
const PAYMENT_COLUMN = 17;                  // column Q, "Payment status"

const USERS = 'Users';
const ORDERS = 'Orders';
const FILES_COLUMN = 22;                    // column V, "Model files"
const PAY_AMOUNT_COLUMN = 23;               // column W, "Pay amount (₹)": the total plus a few paise
const AWAITING = 'Awaiting payment';        // Payment status while the checkout page waits
const SHOP_ITEMS_COLUMN = 24;               // column X, the Shop designs in the order, so their buyers can review them
const REVIEWS = 'Reviews';                  // customer reviews of Shop designs
const PAYMENTS = 'Payments';                // log of every payment the phone app reports
const MAX_REQUESTS_PER_10_MIN = 40;

function doGet(e) {
  const action = e && e.parameter ? String(e.parameter.action || '') : '';
  try {
    if (action === 'shop') return json_(shopPublic_());
    if (action === 'preview') return json_(shopPreview_(String(e.parameter.key || '')));
    if (action === 'video') return json_(shopVideoBytes_(String(e.parameter.key || '')));
    if (action === 'lampOrders') return json_(lampOrdersPublic_());
    if (action === 'reviews') return json_(reviewsPublic_(String(e.parameter.key || '')));
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: 'server_error' });
  }
  return json_({ ok: true, service: 'Extrudo orders' });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e && e.postData ? e.postData.contents : '');
  } catch (err) {
    return json_({ ok: false, error: 'bad_request' });
  }
  if (!body || typeof body !== 'object') return json_({ ok: false, error: 'bad_request' });

  try {
    // The Extrudo Pay phone app signs in with its own secret key, not Google.
    if (body.action === 'paymentReport') return json_(paymentReport_(body));

    const user = verifyGoogleToken_(body.idToken);
    if (!user) return json_({ ok: false, error: 'not_signed_in' });
    // File pieces, upload checks and the checkout page's payment check are
    // limited in other ways, so they skip this count.
    if (body.action !== 'fileChunk' && body.action !== 'fileStatus' && body.action !== 'paymentStatus' && !isOwner_(user) && !withinRateLimit_(user.email)) return json_({ ok: false, error: 'too_many_requests' });

    if (body.action === 'signin') return json_(locked_(function () { return Object.assign(upsertUser_(user, null), { owner: isOwner_(user) }); }));
    if (body.action === 'shopAdmin') return json_(shopAdmin_(user));
    if (body.action === 'shopRead') return json_(shopRead_(user, body));
    if (body.action === 'shopSave') return json_(shopSave_(user, body));
    if (body.action === 'shopScene') return json_(shopScene_(user, body));
    if (body.action === 'shopVideo') return json_(shopVideo_(user, body));
    if (body.action === 'shopMedia') return json_(shopMedia_(user, body));
    if (body.action === 'order') return json_(locked_(function () { return addOrder_(user, body.order); }));
    if (body.action === 'orders') return json_(listOrders_(user));
    if (body.action === 'paymentStatus') return json_(paymentStatus_(user, body));
    if (body.action === 'submitUtr') return json_(locked_(function () { return submitUtr_(user, body); }));
    if (body.action === 'reviewStatus') return json_(reviewStatus_(user, body));
    if (body.action === 'reviewSave') return json_(reviewSave_(user, body));
    if (body.action === 'reviewDelete') return json_(locked_(function () { return reviewDelete_(user, body); }));
    if (body.action === 'reviewHelpful') return json_(locked_(function () { return reviewHelpful_(user, body); }));
    if (body.action === 'fileStart') return json_(fileStart_(user, body));
    if (body.action === 'fileChunk') return json_(fileChunk_(user, body));
    if (body.action === 'fileStatus') return json_(fileStatus_(user, body));
    return json_({ ok: false, error: 'unknown_action' });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: err && err.message === 'busy' ? 'busy' : 'server_error' });
  }
}

// Runs fn while holding the script lock, so two orders never write the same row.
function locked_(fn) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    throw new Error('busy');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Sign-in check ---------- */

function verifyGoogleToken_(token) {
  if (!token || typeof token !== 'string' || token.length > 4096) return null;
  // A token Google has already confirmed is remembered for a few minutes, so a
  // file sent in many pieces isn't slowed down by a check on every piece.
  const cache = CacheService.getScriptCache();
  const key = 'tok:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  const hit = cache.get(key);
  if (hit) {
    const u = JSON.parse(hit);
    if (u.exp * 1000 > Date.now()) return { id: u.id, email: u.email, name: u.name };
  }
  const res = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token),
    { muteHttpExceptions: true }
  );
  if (res.getResponseCode() !== 200) return null;
  const p = JSON.parse(res.getContentText());
  if (p.aud !== GOOGLE_CLIENT_ID) return null;
  if (p.iss !== 'accounts.google.com' && p.iss !== 'https://accounts.google.com') return null;
  if (String(p.email_verified) !== 'true') return null;
  if (Number(p.exp) * 1000 < Date.now()) return null;
  const user = { id: String(p.sub), email: String(p.email).toLowerCase(), name: clean_(p.name || '', 120) };
  const ttl = Math.min(600, Math.floor(Number(p.exp) - Date.now() / 1000));
  if (ttl > 30) cache.put(key, JSON.stringify({ id: user.id, email: user.email, name: user.name, exp: Number(p.exp) }), ttl);
  return user;
}

function withinRateLimit_(email) {
  const cache = CacheService.getScriptCache();
  const key = 'rl:' + email;
  const count = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(count), 600);
  return count <= MAX_REQUESTS_PER_10_MIN;
}

/* ---------- Users ---------- */

function upsertUser_(user, details) {
  const sh = sheet_(USERS);
  const last = lastRow_(sh);
  const emails = last >= 2 ? sh.getRange(2, 3, last - 1, 1).getValues() : [];
  let row = 0;
  for (let i = 0; i < emails.length; i++) {
    if (String(emails[i][0]).toLowerCase() === user.email) { row = i + 2; break; }
  }
  if (!row) {
    row = last + 1;
    ensureRow_(sh, row);
    sh.getRange(row, 1, 1, 5).setValues([[user.id, user.name, user.email, '', new Date()]]);
  }
  if (details) {
    if (details.phone) sh.getRange(row, 4).setValue(details.phone);
    if (details.addressText) sh.getRange(row, 6, 1, 2).setValues([[details.addressText, details.pin]]);
  }
  return { ok: true };
}

/* ---------- Orders ---------- */

function addOrder_(user, o) {
  if (!o || typeof o !== 'object') return { ok: false, error: 'bad_order' };
  const id = String(o.id || '');
  if (!/^EX[A-Z0-9]{4,12}$/.test(id)) return { ok: false, error: 'bad_order' };
  // Without a UTR the order waits for the Extrudo Pay phone app to report the
  // payment, and gets an amount with a few paise added so it can be matched.
  const awaiting = !o.utr;
  if (!awaiting && !/^\d{12}$/.test(String(o.utr || ''))) return { ok: false, error: 'bad_utr' };

  const a = o.address || {};
  const phone = String(a.phone || '');
  const pin = String(a.pin || '');
  if (!/^[6-9]\d{9}$/.test(phone) || !/^[1-9]\d{5}$/.test(pin)) return { ok: false, error: 'bad_address' };

  const items = Array.isArray(o.items) ? o.items.slice(0, 50) : [];
  if (!items.length) return { ok: false, error: 'bad_order' };
  // Shop models are already in your Drive, so their files are linked straight away.
  const shopItems = items.some(function (i) { return i && i.shopKey; }) ? shopData_().items : [];
  const shopLinks = [];
  const lines = items.map(function (i) {
    const qty = Math.max(1, Math.min(100, Math.round(Number(i.qty) || 1)));
    let label = '';
    if (i.shopKey) {
      const it = shopItems.filter(function (x) { return x.key === String(i.shopKey); })[0];
      label = it ? 'Shop: ' : 'Shop (no longer listed): ';
      if (it) shopLinks.push(it);
    }
    return label + clean_(i.name, 120) + ' × ' + qty + ': ' + clean_(i.spec, 300) + ' (₹' + (money_(i.total) || 0) + ')';
  });
  const pieces = items.reduce(function (t, i) { return t + Math.max(1, Math.round(Number(i.qty) || 1)); }, 0);

  const amounts = [o.subtotal, o.setup, o.topUp, o.shipping, o.remote].map(money_);
  if (amounts.some(function (n) { return n === null; })) return { ok: false, error: 'bad_order' };

  const sh = sheet_(ORDERS);
  const last = lastRow_(sh);
  if (last >= 2) {
    const ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === id) {
        if (String(sh.getRange(i + 2, 4).getValue()).toLowerCase() !== user.email) return { ok: false, error: 'bad_order' };
        return { ok: true, duplicate: true, id: id, payAmount: Number(sh.getRange(i + 2, PAY_AMOUNT_COLUMN).getValue()) || null };
      }
    }
  }

  const addressText = [a.line1, a.line2, a.city, a.state].map(function (s) { return clean_(s, 120); }).filter(String).join(', ');
  const arrive = Number(o.arriveBy);
  const expected = arrive > Date.now() && arrive < Date.now() + 60 * 864e5 ? new Date(arrive) : '';
  const row = last + 1;
  ensureRow_(sh, row);

  sh.getRange(row, 1, 1, 14).setValues([[
    id, new Date(), clean_(a.name, 120), user.email, phone, addressText, pin,
    lines.join('\n'), pieces
  ].concat(amounts)]);
  sh.getRange(row, 16, 1, 4).setValues([[awaiting ? '' : String(o.utr), awaiting ? AWAITING : 'Payment being checked', 'New', expected]]);
  const total = amounts.reduce(function (t, n) { return t + n; }, 0);
  const payAmount = awaiting ? uniquePayAmount_(sh, total) : total;
  sh.getRange(row, PAY_AMOUNT_COLUMN).setValue(payAmount);
  if (shopLinks.length) {
    shopItemsColumn_(sh);
    sh.getRange(row, SHOP_ITEMS_COLUMN).setValue(shopLinks.map(function (it) { return it.key; }).filter(function (k, i, all) { return all.indexOf(k) === i; }).join(', '));
  }

  shopLinks.forEach(function (it) {
    addFileLink_(sh, row, 'Shop: ' + it.name, 'https://drive.google.com/file/d/' + it.file + '/view');
  });
  upsertUser_(user, o.saveAddress ? { phone: phone, addressText: addressText, pin: pin } : { phone: phone });
  // An order waiting for payment emails nobody yet: the emails go out when
  // the payment is matched, or when the customer enters a UTR instead.
  if (awaiting) return { ok: true, id: id, payAmount: payAmount };

  const mail = {
    id: id, row: row, name: clean_(a.name, 120), email: user.email, phone: phone,
    address: addressText + ' ' + pin, lines: lines, pieces: pieces, amounts: amounts,
    utr: String(o.utr), expected: expected
  };
  notifyOwner_(mail);
  return { ok: true, id: id, customerEmailed: emailCustomerOrder_(mail) };
}

// Adds the "Shop items" column to the Orders tab the first time it's needed.
function shopItemsColumn_(sh) {
  const max = sh.getMaxColumns();
  if (max < SHOP_ITEMS_COLUMN) sh.insertColumnsAfter(max, SHOP_ITEMS_COLUMN - max);
  const head = sh.getRange(1, SHOP_ITEMS_COLUMN);
  if (!String(head.getValue())) head.setValue('Shop items (used for reviews)');
}

// The order's details, read back from its row, in the shape the emails use.
function mailFromRow_(sh, row) {
  const v = sh.getRange(row, 1, 1, 19).getValues()[0];
  return {
    id: String(v[0]), row: row, name: String(v[2]), email: String(v[3]).trim(), phone: String(v[4]),
    address: String(v[5]) + ' ' + String(v[6]), lines: String(v[7]).split('\n').filter(String),
    pieces: Number(v[8]) || 1, amounts: [9, 10, 11, 12, 13].map(function (i) { return Number(v[i]) || 0; }),
    utr: String(v[15]), expected: v[18] instanceof Date ? v[18] : ''
  };
}

// Sends one email from FROM_EMAIL when Gmail allows it, otherwise from the
// account this script runs as. Takes the same fields as MailApp.sendEmail.
function sendMail_(m) {
  const opts = {};
  ['name', 'htmlBody', 'replyTo'].forEach(function (k) { if (m[k]) opts[k] = m[k]; });
  try {
    if (FROM_EMAIL && GmailApp.getAliases().indexOf(FROM_EMAIL) >= 0) opts.from = FROM_EMAIL;
  } catch (err) {
    console.error('Could not read Gmail aliases: ' + err);
  }
  GmailApp.sendEmail(m.to, m.subject, m.body || '', opts);
}

/* ---------- Email to the shop owner ---------- */

// Emails the owner of this script about a new order. A failed email never
// stops the order from being saved.
function notifyOwner_(o) {
  try {
    const to = NOTIFY_EMAIL || Session.getEffectiveUser().getEmail();
    if (!to) return;
    const total = o.amounts.reduce(function (t, n) { return t + n; }, 0);
    const labels = ['Items', 'Setup fee', 'Minimum order top-up', 'Shipping', 'Remote area'];
    const rupees = function (n) { return '₹' + Number(n).toLocaleString('en-IN'); };
    const when = o.expected ? Utilities.formatDate(o.expected, 'Asia/Kolkata', 'EEE d MMM') : 'not worked out';
    const sheetLink = 'https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/edit#gid=' + sheet_(ORDERS).getSheetId() + '&range=A' + o.row;
    const folderLink = 'https://drive.google.com/drive/folders/' + STL_FOLDER_ID;

    const charges = o.amounts.map(function (n, i) { return [labels[i], n]; }).filter(function (c, i) { return i < 2 || c[1] > 0; });
    const text = [
      'New order ' + o.id + ', ' + rupees(total),
      '',
      'Customer: ' + o.name + ', ' + o.email + ', ' + o.phone,
      'Deliver to: ' + o.address,
      'Expected delivery: ' + when,
      '',
      'Models (' + o.pieces + (o.pieces > 1 ? ' pieces' : ' piece') + '):',
    ].concat(o.lines.map(function (l) { return '- ' + l; })).concat([
      '',
    ]).concat(charges.map(function (c) { return c[0] + ': ' + rupees(c[1]); })).concat([
      'Total: ' + rupees(total),
      '',
      o.paidNote ? 'Payment: ' + o.paidNote + '. Already marked Paid.' : 'UPI reference (UTR): ' + o.utr + '. Check it against your UPI payments, then set Payment status to Paid.',
      '',
      'Order in the sheet: ' + sheetLink,
      'STL files folder: ' + folderLink,
      'The model files are uploading from the customer\'s browser and appear in the Model files column when they finish.'
    ]).join('\n');

    const h = function (v) { return String(v).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
    const row = function (k, v) { return '<tr><td style="padding:4px 16px 4px 0;color:#5A6472;vertical-align:top">' + h(k) + '</td><td style="padding:4px 0">' + v + '</td></tr>'; };
    const html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#18202B;max-width:620px">'
      + '<h2 style="margin:0 0 4px">New order ' + h(o.id) + '</h2>'
      + '<p style="margin:0 0 16px;font-size:18px"><b>' + rupees(total) + '</b>, ' + (o.paidNote ? 'paid' : 'payment being checked') + '</p>'
      + '<table style="border-collapse:collapse">'
      + row('Customer', h(o.name) + '<br>' + h(o.email) + '<br>' + h(o.phone))
      + row('Deliver to', h(o.address))
      + row('Expected delivery', h(when))
      + row('Models', o.lines.map(h).join('<br>'))
      + charges.map(function (c) { return row(c[0], rupees(c[1])); }).join('')
      + row('<b>Total</b>', '<b>' + rupees(total) + '</b>')
      + (o.paidNote ? row('Payment', '<b>' + h(o.paidNote) + '</b>') : row('UPI reference', '<b>' + h(o.utr) + '</b>'))
      + '</table>'
      + (o.paidNote ? '<p>Extrudo Pay matched this payment and marked the order Paid. Start printing.</p>' : '<p>Check the UPI reference against your payments, then set Payment status to Paid in the sheet.</p>')
      + '<p><a href="' + sheetLink + '">Open this order in the sheet</a> &nbsp; <a href="' + folderLink + '">Open the STL files folder</a></p>'
      + '<p style="color:#5A6472">The model files are uploading from the customer\'s browser and appear in the Model files column when they finish.</p>'
      + '</div>';

    sendMail_({
      to: to,
      replyTo: o.email,
      name: 'Extrudo orders',
      subject: 'New order ' + o.id + ': ' + rupees(total) + ' from ' + o.name,
      body: text,
      htmlBody: html
    });
  } catch (err) {
    console.error('Order email failed: ' + err);
  }
}

function listOrders_(user) {
  const sh = sheet_(ORDERS);
  const last = lastRow_(sh);
  if (last < 2) return { ok: true, orders: [] };
  const rows = sh.getRange(2, 1, last - 1, Math.min(SHOP_ITEMS_COLUMN, sh.getMaxColumns())).getValues();
  const iso = function (d) { return d instanceof Date ? d.toISOString() : ''; };
  const orders = rows
    .filter(function (r) { return String(r[3]).toLowerCase() === user.email && String(r[16]) !== AWAITING; })
    .map(function (r) {
      return {
        id: String(r[0]), placedAt: iso(r[1]), items: String(r[7]), pieces: Number(r[8]) || 0,
        total: Number(r[14]) || 0, utr: String(r[15]), payment: String(r[16]), status: String(r[17]),
        expected: iso(r[18]), tracking: String(r[19]),
        files: String(r[FILES_COLUMN - 1]).split('\n').filter(String).length,
        review: canReview_(r) ? shopKeysOf_(r) : []
      };
    })
    .reverse()
    .slice(0, 50);
  return { ok: true, orders: orders };
}

/* ---------- Customer emails ---------- */

// Customer emails always go to the address in the customer's Google sign-in
// (or, for payment emails, the Email column), never to an address typed into
// the website, so nobody can use the site to email someone else.

function escHtml_(v) {
  return String(v).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
}
function rupees_(n) {
  return '₹' + Number(n).toLocaleString('en-IN');
}
function dayText_(d) {
  return d instanceof Date && !isNaN(d) ? Utilities.formatDate(d, 'Asia/Kolkata', 'EEE d MMM') : '';
}

// Sends one customer email in the shop's plain style. rows are [label, text]
// pairs; a label starting with * is shown in bold.
function sendCustomerEmail_(to, subject, heading, intro, rows) {
  const ordersLink = SITE_URL + '#orders';
  const clean = rows.filter(function (r) { return r[1] !== '' && r[1] !== null && r[1] !== undefined; });
  const label = function (k) { return k.replace(/^\*/, ''); };
  const text = [heading, '', intro, '']
    .concat(clean.map(function (r) { return label(r[0]) + ': ' + String(r[1]).split('\n').join('\n  '); }))
    .concat(['', 'Follow your order: ' + ordersLink, 'Questions? Reply to this email.', '', 'Extrudo, 3D printing in Gurgaon'])
    .join('\n');
  const cell = function (r) {
    const bold = r[0].charAt(0) === '*';
    const v = escHtml_(r[1]).split('\n').join('<br>');
    return '<tr><td style="padding:5px 18px 5px 0;color:#5A6472;vertical-align:top;white-space:nowrap">' + escHtml_(label(r[0])) + '</td>'
      + '<td style="padding:5px 0">' + (bold ? '<b>' + v + '</b>' : v) + '</td></tr>';
  };
  const html = '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#18202B;max-width:600px">'
    + '<p style="margin:0 0 18px;font-size:20px;font-weight:bold;color:#2448D8">Extrudo</p>'
    + '<h2 style="margin:0 0 8px;font-size:20px">' + escHtml_(heading) + '</h2>'
    + '<p style="margin:0 0 16px">' + escHtml_(intro) + '</p>'
    + '<table style="border-collapse:collapse;margin:0 0 18px">' + clean.map(cell).join('') + '</table>'
    + '<p style="margin:0 0 18px"><a href="' + ordersLink + '" style="display:inline-block;background:#2448D8;color:#FFFFFF;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:bold">See your orders</a></p>'
    + '<p style="margin:0;color:#5A6472">Questions? Reply to this email.<br>Extrudo, 3D printing in Gurgaon</p>'
    + '</div>';
  sendMail_({ to: to, name: 'Extrudo', subject: subject, body: text, htmlBody: html });
}

// Confirms a new order to the customer. A failed email never stops the order.
function emailCustomerOrder_(o) {
  try {
    const labels = ['Items', 'Setup fee', 'Minimum order top-up', 'Shipping', 'Remote area delivery'];
    const total = o.amounts.reduce(function (t, n) { return t + n; }, 0);
    const charges = o.amounts.map(function (n, i) { return [labels[i], n]; })
      .filter(function (c, i) { return i < 2 || c[1] > 0; })
      .map(function (c) { return [c[0], rupees_(c[1])]; });
    sendCustomerEmail_(o.email,
      'Extrudo order ' + o.id + ' received: ' + rupees_(total),
      'We’ve received your order ' + o.id,
      'Hi ' + o.name + ', thanks for your order. We’re now checking your UPI payment of ' + rupees_(total)
        + ', and printing starts as soon as it’s confirmed, usually within a day.',
      [['Order', o.id], ['Models', o.lines.join('\n')]].concat(charges).concat([
        ['*Total', rupees_(total)],
        ['UPI reference', o.utr],
        ['Deliver to', o.name + '\n' + o.address + '\n' + o.phone],
        ['Expected delivery', dayText_(o.expected) ? dayText_(o.expected) + ' (estimate)' : '']
      ]));
    return true;
  } catch (err) {
    console.error('Customer order email failed: ' + err);
    return false;
  }
}

/**
 * Run this once from the Apps Script editor (choose it in the function list,
 * then click Run). From then on, setting an order's Payment status to Paid in
 * the sheet emails that customer. Running it again is harmless.
 */
function turnOnPaymentEmails() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'onOrderSheetEdit') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('onOrderSheetEdit').forSpreadsheet(SHEET_ID).onEdit().create();
  console.log('Payment emails are on. Set an order\'s Payment status to Paid and the customer gets an email.');
}

// Runs when you edit the sheet. Only edits to the Payment status column matter.
function onOrderSheetEdit(e) {
  try {
    if (!e || !e.range) return;
    const sh = e.range.getSheet();
    if (sh.getName() !== ORDERS) return;
    const first = e.range.getColumn(), last = first + e.range.getNumColumns() - 1;
    if (PAYMENT_COLUMN < first || PAYMENT_COLUMN > last) return;
    const top = e.range.getRow();
    for (let r = Math.max(2, top); r < top + e.range.getNumRows(); r++) emailPaymentReceived_(sh, r);
  } catch (err) {
    console.error('Payment email failed: ' + err);
  }
}

// Emails the customer once when their order is marked Paid.
function emailPaymentReceived_(sh, row) {
  const v = sh.getRange(row, 1, 1, 19).getValues()[0];
  const id = String(v[0]);
  if (String(v[PAYMENT_COLUMN - 1]) !== 'Paid' || !/^EX[A-Z0-9]{4,12}$/.test(id)) return;
  const to = String(v[3]).trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return;
  const props = PropertiesService.getScriptProperties();
  const key = 'paidMail:' + id;
  if (props.getProperty(key)) return;   // already told this customer

  const total = [9, 10, 11, 12, 13].reduce(function (t, i) { return t + (Number(v[i]) || 0); }, 0);
  const expected = dayText_(v[18]);
  sendCustomerEmail_(to,
    'Payment received for Extrudo order ' + id,
    'Payment received, your order is in the print queue',
    'Hi ' + String(v[2]) + ', we’ve matched your UPI payment of ' + rupees_(total) + ' for order ' + id
      + '. It’s now in our print queue.',
    [['Order', id], ['Models', String(v[7])], ['*Paid', rupees_(total)], ['UPI reference', String(v[15])],
     ['Expected delivery', expected ? expected + ' (estimate)' : '']]);
  props.setProperty(key, new Date().toISOString());
}

/* ---------- Extrudo Pay: automatic payment matching ---------- */

// The Extrudo Pay app on the shop owner's phone reads Paytm's "payment
// received" notifications (or bank SMS) and reports each one here. Every
// order waiting for payment has its own amount (the total plus 1 to 99
// paise), so the amount alone says which order was paid.

/**
 * Run this once from the Apps Script editor (choose it in the function list,
 * then click Run). It makes the secret key for the Extrudo Pay app, adds the
 * Payments tab and the Pay amount column, and shows the key in the Execution
 * log. Running it again keeps the same key. Run newPaymentAppKey to replace it.
 */
function setUpPaymentApp() {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('PAYMENT_APP_KEY');
  if (!key) { key = newPaymentKey_(); props.setProperty('PAYMENT_APP_KEY', key); }
  const orders = sheet_(ORDERS);
  if (!String(orders.getRange(1, PAY_AMOUNT_COLUMN).getValue())) orders.getRange(1, PAY_AMOUNT_COLUMN).setValue('Pay amount (₹)');
  paymentsSheet_();
  console.log('Extrudo Pay key: ' + key);
  console.log('In the app, enter this key and the web app URL that ends in /exec (Deploy > Manage deployments).');
}

/** Replaces the Extrudo Pay key. The app stops working until you enter the new one. */
function newPaymentAppKey() {
  const key = newPaymentKey_();
  PropertiesService.getScriptProperties().setProperty('PAYMENT_APP_KEY', key);
  console.log('New Extrudo Pay key (the old one no longer works): ' + key);
}

function newPaymentKey_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

function paymentsSheet_() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sh = ss.getSheetByName(PAYMENTS);
  if (!sh) {
    sh = ss.insertSheet(PAYMENTS);
    sh.getRange(1, 1, 1, 8).setValues([['Received at', 'Source', 'Amount (₹)', 'Payer', 'UPI reference', 'Order', 'Result', 'Message']]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function paymentKeyOk_(given) {
  const key = PropertiesService.getScriptProperties().getProperty('PAYMENT_APP_KEY');
  if (!key || typeof given !== 'string' || !given || given.length > 200) return false;
  const digest = function (s) { return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s)); };
  return digest(given) === digest(key);
}

// One payment reported by the phone app.
function paymentReport_(body) {
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('pay:fails') || 0);
  if (fails >= 20) return { ok: false, error: 'too_many_requests' };
  if (!paymentKeyOk_(body.key)) {
    cache.put('pay:fails', String(fails + 1), 600);
    return { ok: false, error: 'bad_key' };
  }
  if (body.test) return { ok: true, test: true };

  const amount = Math.round(Number(body.amount) * 100) / 100;
  if (!isFinite(amount) || amount <= 0 || amount > 10000000) return { ok: false, error: 'bad_amount' };
  // The app may send the same notification twice (a retry after a timeout).
  const reportId = String(body.id || '').replace(/[^\w:.-]/g, '').slice(0, 100);
  if (reportId) {
    const seen = cache.get('pay:seen:' + reportId);
    if (seen) return JSON.parse(seen);
  }
  const p = {
    source: clean_(body.source, 40), payer: clean_(body.payer, 80), text: clean_(body.text, 300),
    ref: /^\d{12}$/.test(String(body.ref || '')) ? String(body.ref) : ''
  };
  const result = locked_(function () { return matchPayment_(amount, p); });
  if (reportId) cache.put('pay:seen:' + reportId, JSON.stringify(result), 21600);
  return result;
}

function matchPayment_(amount, p) {
  const sh = sheet_(ORDERS);
  const last = lastRow_(sh);
  const paise = Math.round(amount * 100);
  const now = Date.now();
  const open = [];
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, PAY_AMOUNT_COLUMN).getValues().forEach(function (r, i) {
      const status = String(r[PAYMENT_COLUMN - 1]);
      const placed = r[1] instanceof Date ? r[1].getTime() : 0;
      const want = Math.round(Number(r[PAY_AMOUNT_COLUMN - 1]) * 100);
      if ((status === AWAITING || status === 'Payment being checked') && want > 0 && now - placed < 48 * 3600e3) {
        open.push({ row: i + 2, id: String(r[0]), want: want, placed: placed, utr: String(r[15]) });
      }
    });
  }
  let hits = open.filter(function (o) { return o.want === paise; });
  // Some notifications leave out the paise. A whole-rupee amount is accepted
  // only when exactly one order from the last two hours could be meant.
  if (!hits.length && paise % 100 === 0) {
    hits = open.filter(function (o) { return Math.floor(o.want / 100) * 100 === paise && now - o.placed < 2 * 3600e3; });
  }
  const order = hits.length === 1 ? hits[0] : null;
  const cache = CacheService.getScriptCache();
  // The same payment can arrive twice, as a Paytm notification and as a bank SMS.
  const earlier = !order && !hits.length ? cache.get('pay:amt:' + paise) : null;
  const result = order ? 'Matched, marked Paid'
    : earlier ? 'Same payment reported again, already matched'
    : hits.length > 1 ? 'Not matched: more than one order has this amount'
    : 'Not matched: no open order has this amount';
  logPayment_(amount, p, order ? order.id : earlier || '', result);
  if (earlier) return { ok: true, matched: true, order: earlier, repeat: true };
  if (!order) return { ok: true, matched: false, reason: result };
  cache.put('pay:amt:' + paise, order.id, 900);

  const reference = p.ref || (/^\d{12}$/.test(order.utr) ? order.utr : 'Auto: ' + (p.source || 'Extrudo Pay'));
  sh.getRange(order.row, 16, 1, 2).setValues([[reference, 'Paid']]);
  SpreadsheetApp.flush();
  const mail = mailFromRow_(sh, order.row);
  mail.paidNote = '₹' + amount.toFixed(2) + ' via ' + (p.source || 'UPI') + (p.payer ? ' from ' + p.payer : '');
  notifyOwner_(mail);
  try { emailPaymentReceived_(sh, order.row); } catch (err) { console.error('Payment email failed: ' + err); }
  return { ok: true, matched: true, order: order.id };
}

function logPayment_(amount, p, orderId, result) {
  try {
    const sh = paymentsSheet_();
    sh.appendRow([new Date(), p.source, amount, p.payer, p.ref, orderId, result, p.text]);
  } catch (err) {
    console.error('Payment log failed: ' + err);
  }
}

// A pay amount no other waiting order has: the total plus 1 to 99 paise.
function uniquePayAmount_(sh, total) {
  const last = lastRow_(sh);
  const used = {};
  const now = Date.now();
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, PAY_AMOUNT_COLUMN).getValues().forEach(function (r) {
      const placed = r[1] instanceof Date ? r[1].getTime() : 0;
      if (String(r[PAYMENT_COLUMN - 1]) === AWAITING && now - placed < 48 * 3600e3) used[Math.round(Number(r[PAY_AMOUNT_COLUMN - 1]) * 100)] = true;
    });
  }
  const free = [];
  for (let n = 1; n <= 99; n++) if (!used[total * 100 + n]) free.push(n);
  const extra = free.length ? free[Math.floor(Math.random() * free.length)] : 0;
  return (total * 100 + extra) / 100;
}

// The checkout page asks this every few seconds while the customer pays.
function paymentStatus_(user, body) {
  const cache = CacheService.getScriptCache();
  const key = 'ps:' + user.email;
  const count = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(count), 600);
  if (count > 400) return { ok: false, error: 'too_many_requests' };
  const own = findOwnOrder_(user, body.orderId);
  if (!own) return { ok: false, error: 'order_not_found' };
  const v = own.sheet.getRange(own.row, 16, 1, 8).getValues()[0];
  return { ok: true, payment: String(v[1]), payAmount: Number(v[7]) || null };
}

// The customer typed a UTR instead of waiting for the automatic match.
function submitUtr_(user, body) {
  const utr = String(body.utr || '');
  if (!/^\d{12}$/.test(utr)) return { ok: false, error: 'bad_utr' };
  const own = findOwnOrder_(user, body.orderId);
  if (!own) return { ok: false, error: 'order_not_found' };
  const status = String(own.sheet.getRange(own.row, PAYMENT_COLUMN).getValue());
  if (status === 'Paid') return { ok: true, paid: true };
  if (status !== AWAITING) return { ok: true };
  own.sheet.getRange(own.row, 16, 1, 2).setValues([[utr, 'Payment being checked']]);
  SpreadsheetApp.flush();
  const mail = mailFromRow_(own.sheet, own.row);
  notifyOwner_(mail);
  return { ok: true, customerEmailed: emailCustomerOrder_(mail) };
}

/* ---------- Shop ---------- */

// Shop tab columns: Rank, Hide from website, Name, Category, Description,
// STL file (Drive link), Picture colour, then four the website fills in:
// Status, Size (mm), Pictures, Website data. Then more you can fill in, all optional:
// Print timelapse (Drive link), Photo scenes (separated by ;), and what the product
// page offers: Sizes ("Small 75%, Regular 100%, Large 125%", or "One size"), Types
// ("PLA, PETG"), Colours ("Fern green, Graphite") and Videos (Drive or YouTube links),
// then Set price, for designs sold at a price of their own (a lamp with its light, say).
const SHOP_TAB = 'Shop';
const SETTINGS_TAB = 'Settings';
const PRICES_TAB = 'Prices';
const SHOP_COLS = 18;

// AI photos. Gemini places each Shop design in real-looking scenes, starting
// from a clean picture the website renders of the real 3D model. Add your
// Gemini API key in Project Settings > Script properties as GEMINI_API_KEY
// (billing must be on: image models have no free tier). Without a key the
// Shop keeps working with the rendered pictures and videos only.
const AI_IMAGE_MODELS = ['gemini-3.1-flash-image-preview', 'gemini-2.5-flash-image'];
const AI_PHOTOS_PER_MODEL = 4;
const AI_ASPECT = '4:5';
const SHOP_VIDEO_BYTES = 25 * 1024 * 1024;

// The scenes each design is photographed in, in order. The first is the main
// picture on the Shop. Ideas typed into the "Photo scenes" column replace
// these in order: the first idea replaces the first scene, and so on.
const SCENE_HAND = 'held up close to the camera in a person\'s hand, fingers natural and relaxed, with a cosy maker\'s desk softly blurred behind (a cutting mat, a few small tools, warm lamp light)';
const SCENE_MACRO = 'in a macro close-up that fills most of the frame and shows the fine horizontal layer lines of the print, resting on a neutral linen cloth, very shallow depth of field';
const SCENE_BED = 'sitting on the black textured PEI build plate inside an enclosed 3D printer, just finished printing, lit by the printer\'s warm LED light, with the print head softly out of focus above';
const SCENE_PLACES = [
  [/desk|office|stationer|study/i, 'on a tidy light-oak work desk next to a laptop, a notebook and a coffee mug, soft morning light from a window'],
  [/organi[sz]|storage|gridfinity|\bbins?\b/i, 'in an open wooden desk drawer or on a workbench, neatly organising small everyday things around it, soft daylight'],
  [/festive|gift|christmas|diwali|decor|décor/i, 'among festive decorations on a wooden table, with warm fairy lights glowing softly behind'],
  [/home|garden|plant|kitchen/i, 'on a sunlit balcony shelf among potted plants, soft natural daylight'],
  [/car|auto|bike|vehicle/i, 'inside a modern car, near the dashboard and air vents, soft daylight through the windscreen'],
  [/toy|game|fidget|kid/i, 'on a bright, cheerful play table with a few colourful toys around it']
];
const SCENE_DEFAULT = 'on a light wooden shelf in a bright, modern Indian home, with a plant softly blurred behind';

function pricingTab_(name) {
  return SpreadsheetApp.openById(PRICING_SHEET_ID).getSheetByName(name);
}
function text_(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max || 200);
}
function driveIdOf_(link) {
  const m = /[-\w]{25,}/.exec(String(link || ''));
  return m ? m[0] : '';
}
function isOwner_(user) {
  const me = String(Session.getEffectiveUser().getEmail() || '').toLowerCase();
  return !!me && !!user && user.email === me;
}
function aiKey_() {
  return text_(PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY'), 200);
}

// One row of the Shop tab. Works whether or not the sheet has the newer columns yet.
function shopRowOf_(v, row) {
  let data = null;
  try { data = v[10] ? JSON.parse(String(v[10])) : null; } catch (err) { data = null; }
  return {
    row: row, rank: v[0], hide: v[1] === true || /^true$/i.test(String(v[1])),
    name: text_(v[2], 120), cat: text_(v[3], 40), desc: text_(v[4], 600),
    link: text_(v[5], 500), fileId: driveIdOf_(v[5]), colour: text_(v[6], 40),
    status: text_(v[7], 200), data: data,
    lapseId: driveIdOf_(v[11]), lapseLink: text_(v[11], 500), sceneIdeas: text_(v[12], 1000),
    sizes: text_(v[13], 300), types: text_(v[14], 200), colours: text_(v[15], 300), videos: text_(v[16], 1000),
    price: Math.max(0, Math.round(Number(String(v[17]).replace(/[^0-9.]/g, '')) || 0))
  };
}
function shopValues_(sh, row, count) {
  const cols = Math.min(SHOP_COLS, sh.getMaxColumns());
  return sh.getRange(row, 1, count, cols).getValues().map(function (v) {
    while (v.length < SHOP_COLS) v.push('');
    return v;
  });
}
function shopRows_() {
  const sh = pricingTab_(SHOP_TAB);
  if (!sh) return [];
  const last = sh.getLastRow();
  if (last < 2) return [];
  return shopValues_(sh, 2, last - 1).map(function (v, i) { return shopRowOf_(v, i + 2); })
    .filter(function (r) { return r.name || r.link; });
}

// The scenes a row's AI photos should show, one per photo.
function scenesFor_(r) {
  const ideas = String(r.sceneIdeas || '').split(/[;\n]+/).map(function (s) { return text_(s, 300); }).filter(String);
  const hay = r.cat + ' ' + r.name;
  const hit = SCENE_PLACES.filter(function (p) { return p[0].test(hay); })[0];
  const place = hit ? hit[1] : SCENE_DEFAULT;
  return [place, SCENE_HAND, SCENE_MACRO, SCENE_BED].map(function (s, i) { return ideas[i] || s; }).slice(0, AI_PHOTOS_PER_MODEL);
}

function aiPrompt_(r, scene) {
  const d = (r.data && r.data.dims) || [];
  const mm = function (n) { return Math.round(Number(n) || 0); };
  return [
    'Make a photorealistic lifestyle product photo for an online shop, using the attached picture of a 3D-printed object.',
    'Scene: the object is ' + scene + '.',
    'The object is "' + r.name + '"' + (r.cat ? ' (' + r.cat + ')' : '') + '.' + (r.desc ? ' About it: ' + r.desc : ''),
    'Keep the object exactly as it is in the picture: the same shape, proportions, edges, holes, surface details and colour (' + (r.colour || 'as shown') + '). It is matte PLA plastic with fine print layer lines. Do not redesign it, and do not add text, logos or extra copies of it. If it is a holder or container, it may hold a few fitting everyday things.',
    d.length === 3 ? 'Its real size is about ' + mm(d[0]) + ' mm wide, ' + mm(d[1]) + ' mm deep and ' + mm(d[2]) + ' mm tall, so keep everything around it at a believable scale.' : '',
    'Natural light, soft realistic shadows where it touches the surface, gentle depth of field, true-to-life colours, shot on a good camera. The object is the clear hero, sharp and fully in frame.'
  ].filter(String).join('\n');
}

// Asks Gemini for one photo. Tries each model in AI_IMAGE_MODELS until one answers.
function aiImage_(prompt, imageB64, mime) {
  const key = aiKey_();
  if (!key) return { error: 'ai_off' };
  let last = { error: 'ai_failed' };
  for (let m = 0; m < AI_IMAGE_MODELS.length; m++) {
    const model = AI_IMAGE_MODELS[m];
    const parts = [{ text: prompt }];
    if (imageB64) parts.unshift({ inlineData: { mimeType: mime || 'image/jpeg', data: imageB64 } });
    let res;
    try {
      res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'x-goog-api-key': key },
        payload: JSON.stringify({ contents: [{ role: 'user', parts: parts }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: AI_ASPECT } } })
      });
    } catch (err) {
      last = { error: /timeout|timed out/i.test(String(err)) ? 'ai_timeout' : 'ai_failed', detail: text_(err, 300) };
      continue;
    }
    const code = res.getResponseCode(), body = res.getContentText();
    if (code === 404 || (code === 400 && /model|not found|not supported|unsupported/i.test(body) && !/api key/i.test(body))) { last = { error: 'ai_model', detail: model + ': ' + text_(body, 200) }; continue; }
    if (code === 400 && /api key/i.test(body)) return { error: 'ai_key', detail: text_(body, 300) };
    if (code === 401 || code === 403) return { error: 'ai_key', detail: text_(body, 300) };
    if (code === 429) return { error: 'ai_quota', detail: text_(body, 300) };
    if (code !== 200) { last = { error: 'ai_failed', detail: code + ' ' + text_(body, 300) }; continue; }
    let d = null;
    try { d = JSON.parse(body); } catch (err) { d = null; }
    const c = d && d.candidates && d.candidates[0];
    const img = c && c.content && (c.content.parts || []).filter(function (p) { return p.inlineData || p.inline_data; })[0];
    if (!img) return { error: 'ai_no_image', detail: text_((c && c.finishReason) || (d && d.promptFeedback && d.promptFeedback.blockReason) || 'no picture', 200) };
    const inl = img.inlineData || img.inline_data;
    return { model: model, mime: inl.mimeType || inl.mime_type || 'image/png', data: inl.data };
  }
  return last;
}

function shopSpinOn_() {
  const sh = pricingTab_(SETTINGS_TAB);
  if (!sh) return false;
  const v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) {
    if (/3d spin/i.test(String(v[i][0]))) return v[i][1] === true || /^(true|on|yes)$/i.test(String(v[i][1]).trim());
  }
  return false;
}

// Everything the Shop needs, kept for a minute so the website stays quick.
function shopData_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('shop:data');
  if (hit) return JSON.parse(hit);
  const pricesTab = pricingTab_(PRICES_TAB);
  const ratings = ratings_();
  const items = shopRows_()
    .filter(function (r) { return !r.hide && r.name && r.data && r.data.key && r.fileId && r.data.file === r.fileId; })
    .map(function (r, i) {
      const rank = typeof r.rank === 'number' ? r.rank : (String(r.rank).trim() && isFinite(Number(r.rank)) ? Number(r.rank) : null);
      return {
        key: r.data.key, name: r.name, cat: r.cat, desc: r.desc, colour: r.colour,
        dims: r.data.dims, vol: r.data.vol, area: r.data.area, pics: r.data.pics || [],
        scenes: (r.data.scenes || []).filter(String), video: r.data.video || '', vtype: r.data.vtype || '',
        preview: r.data.preview || '', file: r.fileId, rank: rank, order: i,
        added: r.data.added || r.data.at || '',
        sizes: r.sizes, types: r.types, colours: r.colours, videos: r.videos, price: r.price,
        rating: ratings[r.data.key] || null
      };
    });
  items.sort(function (a, b) {
    if (a.rank !== null && b.rank !== null && a.rank !== b.rank) return a.rank - b.rank;
    if (a.rank !== null && b.rank === null) return -1;
    if (a.rank === null && b.rank !== null) return 1;
    return a.order - b.order;
  });
  const out = { spin: shopSpinOn_(), prices: pricesTab ? pricesTab.getDataRange().getDisplayValues() : [], items: items, at: new Date().toISOString() };
  try { cache.put('shop:data', JSON.stringify(out), SHOP_CACHE_SECONDS); } catch (err) { /* too big to keep; read fresh next time */ }
  return out;
}

// What anyone visiting the website gets. File IDs of the STL files stay on the server.
function shopPublic_() {
  const d = shopData_();
  return {
    ok: true, spin: d.spin, prices: d.prices, at: d.at, reviews: true, lampOrders: true,
    items: d.items.map(function (it) {
      return {
        key: it.key, name: it.name, cat: it.cat, desc: it.desc, colour: it.colour, dims: it.dims, vol: it.vol, area: it.area,
        pics: it.pics, scenes: it.scenes || [], video: it.video || '', vtype: it.vtype || '',
        spin: d.spin && !!it.preview, added: it.added || '',
        sizes: it.sizes || '', types: it.types || '', colours: it.colours || '', videos: it.videos || '', price: it.price || 0,
        rating: it.rating || null
      };
    })
  };
}

// The last 10 paid orders with a lamp in them, for the Photo Lamp page. Anyone can
// ask for this, so it holds only the lamp, its colour, the day and the order's
// status. Item names come from the customer's browser: they are matched against
// the lists here and never passed on as they are.
const LAMP_COLOURS = ['Cobalt blue', 'Snow white', 'Graphite', 'Signal red', 'Fern green', 'Sunflower'];
const LAMP_STATUSES = ['New', 'Printing', 'Printed', 'Packed', 'Shipped', 'Delivered'];
const LAMP_ORDERS_SHOWN = 10;

function lampOrdersPublic_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('lamp:orders');
  if (hit) return JSON.parse(hit);
  const ready = shopRows_().filter(function (r) { return !r.hide && r.data && r.data.key && /\blamp\b/i.test(r.name); });
  const lampOf = function (line) {
    const m = /^(.+) × (\d{1,3}): (.*)$/.exec(line);
    if (!m) return null;
    const own = /^Photo Lamp, (Framed|Round)$/.exec(m[1]);
    const row = own ? null : ready.filter(function (r) { return m[1] === 'Shop: ' + r.name; })[0];
    if (!own && !row) return null;
    const colour = LAMP_COLOURS.filter(function (c) { return m[3].indexOf(c) >= 0; })[0] || '';
    return own ? { shape: own[1].toLowerCase(), colour: colour, qty: Number(m[2]) } : { key: row.data.key, colour: colour, qty: Number(m[2]) };
  };
  const sh = sheet_(ORDERS);
  const last = lastRow_(sh);
  const rows = last < 2 ? [] : sh.getRange(2, 1, last - 1, 18).getValues();
  const orders = [];
  for (let i = rows.length - 1; i >= 0 && orders.length < LAMP_ORDERS_SHOWN; i--) {
    const r = rows[i], status = String(r[17]).trim();
    if (String(r[PAYMENT_COLUMN - 1]) !== 'Paid' || LAMP_STATUSES.indexOf(status) < 0) continue;
    const lamps = String(r[7]).split('\n').map(lampOf).filter(Boolean).slice(0, 5);
    if (!lamps.length) continue;
    orders.push({ day: r[1] instanceof Date ? Utilities.formatDate(r[1], 'Asia/Kolkata', 'yyyy-MM-dd') : '', status: status, lamps: lamps });
  }
  const out = { ok: true, orders: orders };
  cache.put('lamp:orders', JSON.stringify(out), 120);
  return out;
}

// The lighter 3D copy of a Shop model, only while 3D spin is ticked in Settings.
function shopPreview_(key) {
  const d = shopData_();
  if (!d.spin) return { ok: false, error: 'spin_off' };
  const it = d.items.filter(function (x) { return x.key === key; })[0];
  if (!it || !it.preview) return { ok: false, error: 'not_found' };
  return { ok: true, data: Utilities.base64Encode(DriveApp.getFileById(it.preview).getBlob().getBytes()) };
}

// A Shop video, for browsers that can't play it straight from Drive.
function shopVideoBytes_(key) {
  const it = shopData_().items.filter(function (x) { return x.key === key; })[0];
  if (!it || !it.video) return { ok: false, error: 'not_found' };
  const f = DriveApp.getFileById(it.video);
  if (f.getSize() > SHOP_VIDEO_BYTES) return { ok: false, error: 'too_big' };
  return { ok: true, type: it.vtype || f.getMimeType(), data: Utilities.base64Encode(f.getBlob().getBytes()) };
}

function setShopStatus_(sh, r, text) {
  if (r.status !== text) sh.getRange(r.row, 8).setValue(text);
}

// What a row still needs: its rendered pictures, AI photos, and video.
function shopNeeds_(r, sig, aiOn) {
  const d = r.data || {};
  const ready = !!(d.sig && d.sig === sig);
  const want = scenesFor_(r);
  const have = ready ? (d.scenes || []) : [], said = ready ? (d.sceneText || []) : [];
  const todo = aiOn ? want.map(function (s, i) { return !have[i] || said[i] !== s ? i : -1; }).filter(function (i) { return i >= 0; }) : [];
  const videoOf = videoOf_(sig, ready ? have.slice(0, want.length) : [], r.lapseId);
  return { ready: ready, scenes: want, todo: todo, needVideo: !ready || !d.video || d.videoOf !== videoOf };
}
function videoOf_(sig, scenes, lapseId) {
  return [sig, (scenes || []).join(','), lapseId || ''].join('|');
}
function sigOf_(r, f) {
  return r.fileId + ':' + f.getLastUpdated().getTime() + ':' + r.colour;
}

// For the owner's Update shop button: which rows need pictures, AI photos or a video made.
function shopAdmin_(user) {
  if (!isOwner_(user)) return { ok: false, error: 'not_owner' };
  const sh = pricingTab_(SHOP_TAB);
  if (!sh) return { ok: false, error: 'no_shop_tab' };
  const aiOn = !!aiKey_();
  const items = shopRows_().map(function (r) {
    const item = { row: r.row, name: r.name || 'Row ' + r.row, colour: r.colour, hide: r.hide, ready: false, need: false, error: '' };
    if (!r.name) { setShopStatus_(sh, r, 'Add a name'); item.error = 'no_name'; return item; }
    if (!r.fileId) { setShopStatus_(sh, r, 'Add the STL file link'); item.error = 'no_link'; return item; }
    let f;
    try { f = DriveApp.getFileById(r.fileId); f.getName(); } catch (err) {
      setShopStatus_(sh, r, 'Can’t open this link. Paste the Drive link of an .stl file in your Drive.');
      item.error = 'bad_link'; return item;
    }
    const size = f.getSize();
    if (size > MAX_FILE_BYTES) { setShopStatus_(sh, r, 'This file is over 100 MB'); item.error = 'too_big'; return item; }
    if (size < 84) { setShopStatus_(sh, r, 'This file is empty or isn’t an STL'); item.error = 'empty'; return item; }
    item.fileId = r.fileId; item.size = size; item.fileName = f.getName();
    item.sig = sigOf_(r, f);
    const n = shopNeeds_(r, item.sig, aiOn);
    const d = r.data || {};
    item.ready = n.ready; item.need = !n.ready;
    item.sceneTodo = n.todo; item.sceneCount = n.scenes.length; item.needVideo = n.needVideo;
    item.scenes = n.ready ? (d.scenes || []).slice(0, n.scenes.length) : [];
    item.pics = n.ready ? (d.pics || []) : [];
    item.video = n.ready ? d.video || '' : ''; item.reel = n.ready ? d.reel || '' : '';
    if (r.lapseLink) {
      try {
        const lf = DriveApp.getFileById(r.lapseId);
        item.lapse = { id: r.lapseId, size: lf.getSize(), type: lf.getMimeType(), name: lf.getName() };
        if (item.lapse.size > MAX_FILE_BYTES) { item.lapse = null; item.lapseError = 'The timelapse is over 100 MB'; }
      } catch (err) { item.lapseError = 'Can’t open the timelapse link'; }
    }
    const todo = [];
    if (item.need) todo.push('pictures');
    if (n.todo.length) todo.push(n.todo.length + ' AI ' + (n.todo.length > 1 ? 'photos' : 'photo'));
    if (n.needVideo) todo.push('a video');
    if (todo.length) setShopStatus_(sh, r, 'Needs ' + todo.join(', ').replace(/, ([^,]*)$/, ' and $1') + ': tap Update shop on the website' + (item.lapseError ? '. ' + item.lapseError : ''));
    else if (item.lapseError) setShopStatus_(sh, r, 'Ready. ' + item.lapseError);
    return item;
  });
  return { ok: true, ai: aiOn, items: items, sheetUrl: 'https://docs.google.com/spreadsheets/d/' + PRICING_SHEET_ID + '/edit#gid=' + sh.getSheetId() };
}

// Sends the owner's browser one 8 MB piece of a Shop STL or print timelapse, so it can make pictures and videos.
function shopRead_(user, body) {
  if (!isOwner_(user)) return { ok: false, error: 'not_owner' };
  const id = String(body.fileId || '');
  if (!id || !shopRows_().some(function (r) { return r.fileId === id || r.lapseId === id; })) return { ok: false, error: 'not_found' };
  const offset = Math.max(0, Math.floor(Number(body.offset) || 0));
  const res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media&supportsAllDrives=true', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: 'bytes=' + offset + '-' + (offset + SHOP_READ_BYTES - 1) },
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code !== 200 && code !== 206) return driveFailure_('Shop file read', res);
  const bytes = res.getContent();
  const h = res.getHeaders();
  const m = /\/(\d+)\s*$/.exec(String(h['Content-Range'] || h['content-range'] || ''));
  const total = code === 206 && m ? Number(m[1]) : offset + bytes.length;
  return { ok: true, data: Utilities.base64Encode(bytes), size: total, done: offset + bytes.length >= total };
}

// Sends the owner's browser a saved Shop picture or AI photo, to use in a new video.
function shopMedia_(user, body) {
  if (!isOwner_(user)) return { ok: false, error: 'not_owner' };
  const id = String(body.id || '');
  const ok = id && shopRows_().some(function (r) { return r.data && ((r.data.pics || []).indexOf(id) >= 0 || (r.data.scenes || []).indexOf(id) >= 0); });
  if (!ok) return { ok: false, error: 'not_found' };
  const blob = DriveApp.getFileById(id).getBlob();
  return { ok: true, type: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

// The row the browser is working on, checked against the sheet.
function shopRowFor_(sh, body) {
  const rowNo = Math.floor(Number(body.row));
  if (!sh || !(rowNo >= 2 && rowNo <= sh.getLastRow())) return null;
  const r = shopRowOf_(shopValues_(sh, rowNo, 1)[0], rowNo);
  if (!r.fileId || r.fileId !== String(body.fileId || '')) return null;
  return r;
}
function trash_(ids) {
  (ids || []).forEach(function (id) {
    if (!id) return;
    try { DriveApp.getFileById(id).setTrashed(true); } catch (err) { /* already gone */ }
  });
}
function savePublic_(bytes, type, name) {
  const f = DriveApp.getFolderById(SHOP_PICTURES_FOLDER_ID).createFile(Utilities.newBlob(bytes, type, name));
  f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return f.getId();
}

// Writes the row's Status, Pictures links and Website data, and refreshes the Shop.
function writeShopRow_(sh, rowNo, data, status) {
  const links = [];
  (data.pics || []).forEach(function (id, i) { links.push(['Picture ' + (i + 1), 'https://drive.google.com/file/d/' + id + '/view']); });
  (data.scenes || []).forEach(function (id, i) { if (id) links.push(['AI photo ' + (i + 1), 'https://drive.google.com/file/d/' + id + '/view']); });
  if (data.video) links.push(['Video', 'https://drive.google.com/file/d/' + data.video + '/view']);
  if (data.reel) links.push(['Reel 9:16', 'https://drive.google.com/file/d/' + data.reel + '/view']);
  const text = links.map(function (l) { return l[0]; }).join(', ');
  const rich = SpreadsheetApp.newRichTextValue().setText(text || ' ');
  let at = 0;
  links.forEach(function (l) { rich.setLinkUrl(at, at + l[0].length, l[1]); at += l[0].length + 2; });
  if (status) sh.getRange(rowNo, 8).setValue(status);
  sh.getRange(rowNo, 10).setRichTextValue(rich.build());
  sh.getRange(rowNo, 11).setValue(JSON.stringify(data));
  CacheService.getScriptCache().remove('shop:data');
}
function madeAt_() {
  return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'd MMM, h:mm a');
}
function readyText_(data) {
  const parts = [(data.pics || []).length + ' pictures'];
  const ai = (data.scenes || []).filter(String).length;
  if (ai) parts.push(ai + ' AI ' + (ai > 1 ? 'photos' : 'photo'));
  if (data.video) parts.push('video');
  return 'Ready: ' + parts.join(', ') + '. Updated ' + madeAt_();
}

// Saves the pictures, 3D preview and measurements the owner's browser made for one Shop row.
function shopSave_(user, body) {
  if (!isOwner_(user)) return { ok: false, error: 'not_owner' };
  const sh = pricingTab_(SHOP_TAB);
  const r = shopRowFor_(sh, body);
  if (!r) return { ok: false, error: 'row_changed' };

  const dims = (Array.isArray(body.dims) ? body.dims : []).slice(0, 3).map(Number);
  const vol = Number(body.vol), area = Number(body.area);
  if (dims.length !== 3 || !dims.every(function (d) { return isFinite(d) && d > 0 && d < 10000; }) || !(vol > 0) || !(area > 0)) return { ok: false, error: 'bad_model' };
  const pics = (Array.isArray(body.pics) ? body.pics : []).slice(0, 4).map(function (b) { return Utilities.base64Decode(String(b)); });
  if (!pics.length || pics.some(function (b) { return !b.length || b.length > 800 * 1024; })) return { ok: false, error: 'bad_pictures' };
  const preview = body.preview ? Utilities.base64Decode(String(body.preview)) : null;
  if (preview && preview.length > 24 * 1024 * 1024) return { ok: false, error: 'preview_too_big' };

  const name = text_(r.name, 80) || 'Model';
  const picIds = pics.map(function (bytes, i) { return savePublic_(bytes, 'image/jpeg', name + ' ' + (i + 1) + '.jpg'); });
  const previewId = preview ? DriveApp.getFolderById(SHOP_PREVIEWS_FOLDER_ID).createFile(Utilities.newBlob(preview, 'application/octet-stream', name + '.preview')).getId() : '';

  const f = DriveApp.getFileById(r.fileId);
  const sig = sigOf_(r, f);
  return locked_(function () {
    const now = shopRowFor_(sh, body);
    if (!now) { trash_(picIds.concat([previewId])); return { ok: false, error: 'row_changed' }; }
    const old = now.data;
    // A new STL or picture colour means the AI photos and video show the old look, so they go too.
    const same = !!(old && old.sig === sig);
    trash_(old ? (old.pics || []).concat([old.preview]).concat(same ? [] : (old.scenes || []).concat([old.video, old.reel])) : []);
    const round = function (n, d) { const k = Math.pow(10, d); return Math.round(n * k) / k; };
    const data = {
      key: (old && old.key) || Utilities.getUuid().replace(/-/g, '').slice(0, 12),
      file: r.fileId, sig: sig,
      vol: round(vol, 1), area: round(area, 1), dims: dims.map(function (d) { return round(d, 2); }),
      pics: picIds, preview: previewId, tris: Math.floor(Number(body.tris) || 0), at: new Date().toISOString(),
      // When the design first went into the Shop. Making new pictures later keeps it.
      added: (old && (old.added || old.at)) || new Date().toISOString()
    };
    if (same) ['scenes', 'sceneText', 'video', 'reel', 'vtype', 'videoOf'].forEach(function (k) { if (old[k] !== undefined) data[k] = old[k]; });
    sh.getRange(now.row, 9).setValue(dims.map(function (d) { return Math.round(d); }).join(' × ') + ' mm');
    writeShopRow_(sh, now.row, data, readyText_(data));
    return { ok: true, key: data.key };
  });
}

// Makes one AI photo of a Shop design, from a clean picture the owner's browser rendered.
// The Gemini call happens outside the lock, so orders keep flowing meanwhile.
function shopScene_(user, body) {
  if (!isOwner_(user)) return { ok: false, error: 'not_owner' };
  if (!aiKey_()) return { ok: false, error: 'ai_off' };
  const sh = pricingTab_(SHOP_TAB);
  const r = shopRowFor_(sh, body);
  if (!r || !r.data || !r.data.sig) return { ok: false, error: 'row_changed' };
  const index = Math.floor(Number(body.index));
  const scenes = scenesFor_(r);
  if (!(index >= 0 && index < scenes.length)) return { ok: false, error: 'bad_scene' };
  const mime = /^image\/(png|jpeg)$/.test(String(body.type)) ? String(body.type) : 'image/jpeg';
  const image = String(body.image || '');
  if (!image || image.length > 6 * 1024 * 1024) return { ok: false, error: 'bad_picture' };

  const ai = aiImage_(aiPrompt_(r, scenes[index]), image, mime);
  if (ai.error) return { ok: false, error: ai.error, detail: ai.detail || '' };
  let blob = Utilities.newBlob(Utilities.base64Decode(ai.data), ai.mime, 'ai');
  try { const jpg = blob.getAs('image/jpeg'); if (jpg.getBytes().length < blob.getBytes().length) blob = jpg; } catch (err) { /* keep the original */ }
  const type = blob.getContentType() || ai.mime;
  const name = (text_(r.name, 80) || 'Model') + ' AI ' + (index + 1) + (type === 'image/png' ? '.png' : '.jpg');
  const bytes = blob.getBytes();
  const id = savePublic_(bytes, type, name);

  return locked_(function () {
    const now = shopRowFor_(sh, body);
    if (!now || !now.data || now.data.sig !== r.data.sig) { trash_([id]); return { ok: false, error: 'row_changed' }; }
    const data = now.data;
    data.scenes = (data.scenes || []).slice(0, AI_PHOTOS_PER_MODEL);
    data.sceneText = (data.sceneText || []).slice(0, AI_PHOTOS_PER_MODEL);
    while (data.scenes.length < index) { data.scenes.push(''); data.sceneText.push(''); }
    trash_([data.scenes[index]]);
    data.scenes[index] = id; data.sceneText[index] = scenes[index]; data.aiModel = ai.model;
    writeShopRow_(sh, now.row, data, readyText_(data));
    return { ok: true, id: id, index: index, type: type, data: Utilities.base64Encode(bytes), model: ai.model };
  });
}

// Saves the square video (for the website) and the 9:16 one (for Reels) the owner's browser made.
function shopVideo_(user, body) {
  if (!isOwner_(user)) return { ok: false, error: 'not_owner' };
  const sh = pricingTab_(SHOP_TAB);
  const r = shopRowFor_(sh, body);
  if (!r || !r.data || !r.data.sig) return { ok: false, error: 'row_changed' };
  const type = /^video\/(mp4|webm)$/.test(String(body.type)) ? String(body.type) : '';
  if (!type) return { ok: false, error: 'bad_video' };
  const ext = type === 'video/mp4' ? '.mp4' : '.webm';
  const square = body.video ? Utilities.base64Decode(String(body.video)) : null;
  const reel = body.reel ? Utilities.base64Decode(String(body.reel)) : null;
  if (!square || !square.length || square.length > SHOP_VIDEO_BYTES || (reel && reel.length > SHOP_VIDEO_BYTES)) return { ok: false, error: 'bad_video' };
  const name = text_(r.name, 80) || 'Model';
  const videoId = savePublic_(square, type, name + ' video' + ext);
  const reelId = reel && reel.length ? savePublic_(reel, type, name + ' reel 9x16' + ext) : '';

  return locked_(function () {
    const now = shopRowFor_(sh, body);
    if (!now || !now.data || now.data.sig !== r.data.sig) { trash_([videoId, reelId]); return { ok: false, error: 'row_changed' }; }
    const data = now.data;
    trash_([data.video, data.reel]);
    data.video = videoId; data.reel = reelId; data.vtype = type;
    data.videoOf = videoOf_(data.sig, (data.scenes || []).slice(0, scenesFor_(now).length), now.lapseId);
    writeShopRow_(sh, now.row, data, readyText_(data));
    return { ok: true, video: videoId, reel: reelId };
  });
}

/**
 * Run this once from the Apps Script editor after adding GEMINI_API_KEY in
 * Project Settings > Script properties. It makes one test photo (about ₹6)
 * and tells you in the log whether AI photos will work.
 */
function testAiPhotos() {
  if (!aiKey_()) { console.log('No key yet. In Project Settings > Script properties, add GEMINI_API_KEY with your key from aistudio.google.com.'); return; }
  const r = aiImage_('A photorealistic product photo of a small green 3D-printed pen holder on a light-oak desk, soft morning light.', '', '');
  if (r.error) {
    const help = {
      ai_key: 'Google refused the key. Copy it again from aistudio.google.com (API keys) and paste it into GEMINI_API_KEY.',
      ai_quota: 'The key works, but image models need billing. In aistudio.google.com, open Billing and link a billing account to this key’s project.',
      ai_model: 'None of the models in AI_IMAGE_MODELS answered. Google may have renamed them: check ai.google.dev/gemini-api/docs/models.',
      ai_timeout: 'Gemini took too long. Run this again.'
    };
    console.log('AI photos don’t work yet: ' + (help[r.error] || r.error) + '\n' + (r.detail || ''));
    return;
  }
  console.log('AI photos work, using ' + r.model + '. The picture was ' + Math.round(r.data.length * 0.75 / 1024) + ' KB. Open the website’s Shop page and tap Update shop.');
}

/* ---------- Reviews ---------- */

// Only customers who bought a design can review it: the order must be Paid, and
// Shipped or Delivered. Each customer has one review per design, which they can
// change or delete. Reviews show on the website straight away.
//
// In the Reviews tab you can tick "Hide from website" for spam or abuse, and
// type an answer in "Reply from Extrudo", which shows under the review. Both
// reach the website within a minute. Email addresses never leave the sheet.
const REVIEW_HEAD = ['Review ID', 'Date', 'Product key', 'Product', 'Stars', 'Title', 'Review', 'Name shown', 'Bought', 'Photos', 'Order', 'Email', 'Hide from website', 'Reply from Extrudo', 'Helpful votes'];
const REVIEW_PHOTOS = 4;
const REVIEW_PHOTO_BYTES = 800 * 1024;

function reviewsSheet_(create) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sh = ss.getSheetByName(REVIEWS);
  if (!sh && create) {
    sh = ss.insertSheet(REVIEWS);
    sh.getRange(1, 1, 1, REVIEW_HEAD.length).setValues([REVIEW_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
    // Plain text, so a title like "5/5" isn't turned into a date.
    [6, 7, 8, 9, 10, 14, 15].forEach(function (c) { sh.getRange(2, c, sh.getMaxRows() - 1, 1).setNumberFormat('@'); });
    sh.setColumnWidth(7, 360);
    sh.setColumnWidth(14, 260);
  }
  return sh;
}

// Text as the customer typed it, line breaks kept. A leading = + - or @ is escaped, so it's never a formula.
function longText_(v, max) {
  let s = String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}
function unescape_(v) {
  return String(v == null ? '' : v).replace(/^'(?=[=+\-@])/, '');
}
function idList_(v) {
  return String(v || '').split(/[,\s]+/).filter(String);
}

function reviewRows_() {
  const sh = reviewsSheet_(false);
  if (!sh) return [];
  const last = lastRow_(sh);
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, REVIEW_HEAD.length).getValues().map(function (v, i) {
    return {
      row: i + 2, id: String(v[0]), at: v[1] instanceof Date ? v[1].toISOString() : '', key: String(v[2]), product: String(v[3]),
      stars: Math.max(1, Math.min(5, Math.round(Number(v[4]) || 0))), title: unescape_(v[5]), text: unescape_(v[6]), name: unescape_(v[7]),
      bought: String(v[8]), photos: idList_(v[9]), order: String(v[10]), email: String(v[11]).trim().toLowerCase(),
      hide: v[12] === true || /^true$/i.test(String(v[12])), reply: unescape_(v[13]), votes: idList_(v[14])
    };
  }).filter(function (r) { return r.id && r.key; });
}

// The average and number of reviews of each design, for the Shop cards.
function ratings_() {
  const by = {};
  try {
    reviewRows_().forEach(function (r) {
      if (r.hide) return;
      const b = by[r.key] || (by[r.key] = { sum: 0, count: 0 });
      b.sum += r.stars; b.count++;
    });
  } catch (err) { console.error('Ratings failed: ' + err); }
  Object.keys(by).forEach(function (k) { by[k] = { avg: Math.round(by[k].sum / by[k].count * 10) / 10, count: by[k].count }; });
  return by;
}

// The reviews of one design, as anyone visiting its page sees them.
function reviewsPublic_(key) {
  if (!/^[\w-]{6,40}$/.test(key)) return { ok: false, error: 'not_found' };
  const cache = CacheService.getScriptCache();
  const hit = cache.get('rv:' + key);
  if (hit) return JSON.parse(hit);
  const out = {
    ok: true,
    reviews: reviewRows_().filter(function (r) { return r.key === key && !r.hide; }).reverse().slice(0, 300).map(function (r) {
      return { id: r.id, at: r.at, stars: r.stars, title: r.title, text: r.text, name: r.name, bought: r.bought, photos: r.photos, reply: r.reply, helpful: r.votes.length };
    })
  };
  try { cache.put('rv:' + key, JSON.stringify(out), SHOP_CACHE_SECONDS); } catch (err) { /* too big to keep; read fresh next time */ }
  return out;
}
function reviewsChanged_(key) {
  CacheService.getScriptCache().removeAll(['rv:' + key, 'shop:data']);
}

// An Orders row whose Shop designs can be reviewed: paid for, and on its way or delivered.
function canReview_(r) {
  return String(r[PAYMENT_COLUMN - 1]) === 'Paid' && /^(shipped|delivered)$/i.test(String(r[17]).trim());
}
// The Shop designs in an Orders row. Orders from before the "Shop items" column are matched by name.
function shopKeysOf_(r) {
  const keys = idList_(r[SHOP_ITEMS_COLUMN - 1]);
  if (keys.length || String(r[7]).indexOf('Shop: ') < 0) return keys;
  return shopData_().items.filter(function (it) { return ('\n' + r[7]).indexOf('\nShop: ' + it.name + ' ×') >= 0; }).map(function (it) { return it.key; });
}
// What the customer picked, from the order's line: "Regular size, PLA in Fern green".
function boughtText_(lines, name) {
  const line = String(lines).split('\n').filter(function (l) { return l.indexOf('Shop: ' + name + ' ×') === 0; })[0] || '';
  const m = /× \d+: ((?:[^,]+ size(?: \([\d.]+%\))?, )?[^,]+ in [^,]+),/.exec(line);
  return m ? text_(m[1].replace(/ \(\d+(?:\.\d+)?%\)/, ''), 120) : '';
}
// This customer's best order of one design: a reviewable one if there is one.
function purchaseOf_(user, it) {
  const sh = sheet_(ORDERS);
  const last = lastRow_(sh);
  if (last < 2) return null;
  const rows = sh.getRange(2, 1, last - 1, Math.min(SHOP_ITEMS_COLUMN, sh.getMaxColumns())).getValues()
    .filter(function (r) { return String(r[3]).toLowerCase() === user.email && String(r[PAYMENT_COLUMN - 1]) === 'Paid' && shopKeysOf_(r).indexOf(it.key) >= 0; });
  if (!rows.length) return null;
  const ready = rows.filter(canReview_);
  const from = ready.length ? ready : rows, r = from[from.length - 1];
  return { ready: !!ready.length, order: String(r[0]), bought: boughtText_(r[7], it.name) };
}
function shopItemByKey_(key) {
  return shopData_().items.filter(function (x) { return x.key === String(key || ''); })[0] || null;
}
function voterId_(user) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'helpful:' + user.id)).slice(0, 12);
}

// Whether the signed-in customer can review this design, their review if they wrote one, and the reviews they found helpful.
function reviewStatus_(user, body) {
  const it = shopItemByKey_(body.key);
  if (!it) return { ok: false, error: 'not_found' };
  const all = reviewRows_().filter(function (r) { return r.key === it.key; });
  const mine = all.filter(function (r) { return r.email === user.email; })[0] || null;
  const buy = purchaseOf_(user, it);
  const me = voterId_(user);
  return {
    ok: true, can: !!(mine || (buy && buy.ready)), why: mine || (buy && buy.ready) ? '' : buy ? 'not_shipped' : 'not_bought',
    mine: mine ? { id: mine.id, stars: mine.stars, title: mine.title, text: mine.text, name: mine.name, photos: mine.photos, hidden: mine.hide } : null,
    voted: all.filter(function (r) { return r.votes.indexOf(me) >= 0; }).map(function (r) { return r.id; })
  };
}

function isJpeg_(b) {
  return b.length > 100 && (b[0] & 255) === 255 && (b[1] & 255) === 216 && (b[2] & 255) === 255;
}

// Adds the customer's review, or changes the one they already wrote.
function reviewSave_(user, body) {
  const it = shopItemByKey_(body.key);
  if (!it) return { ok: false, error: 'not_found' };
  const stars = Number(body.stars);
  if (!(stars >= 1 && stars <= 5 && stars === Math.floor(stars))) return { ok: false, error: 'bad_stars' };
  const own = function (r) { return r.key === it.key && r.email === user.email; };
  const before = reviewRows_().filter(own)[0] || null;
  const buy = purchaseOf_(user, it);
  if (!before && !buy) return { ok: false, error: 'not_bought' };
  if (!before && !buy.ready) return { ok: false, error: 'not_shipped' };

  const keep = (Array.isArray(body.keep) ? body.keep : []).map(String).filter(function (id) { return before && before.photos.indexOf(id) >= 0; });
  const fresh = (Array.isArray(body.photos) ? body.photos : []).slice(0, Math.max(0, REVIEW_PHOTOS - keep.length)).map(function (b) { return Utilities.base64Decode(String(b)); });
  if (fresh.some(function (b) { return !isJpeg_(b) || b.length > REVIEW_PHOTO_BYTES; })) return { ok: false, error: 'bad_photo' };
  const added = fresh.map(function (b, i) { return savePublic_(b, 'image/jpeg', 'Review photo, ' + (text_(it.name, 80) || 'Model') + ' ' + (i + 1) + '.jpg'); });

  const title = longText_(String(body.title || '').replace(/\n/g, ' '), 100), text = longText_(body.text, 2000);
  const name = longText_(String(body.name || user.name || '').replace(/\n/g, ' '), 40) || 'Extrudo customer';
  let saved;
  try { saved = locked_(function () {
    const sh = reviewsSheet_(true);
    const now = reviewRows_().filter(own)[0] || null;
    const photos = keep.concat(added).join(', ');
    if (now) {
      sh.getRange(now.row, 2).setValue(new Date());
      sh.getRange(now.row, 5, 1, 4).setValues([[stars, title, text, name]]);
      sh.getRange(now.row, 10).setValue(photos);
      trash_(now.photos.filter(function (id) { return keep.indexOf(id) < 0; }));
      return { id: now.id, row: now.row, isNew: false };
    }
    const row = lastRow_(sh) + 1;
    ensureRow_(sh, row);
    const id = 'R' + Utilities.getUuid().replace(/-/g, '').slice(0, 10).toUpperCase();
    sh.getRange(row, 1, 1, REVIEW_HEAD.length).setValues([[id, new Date(), it.key, it.name, stars, title, text, name, buy.bought, photos, buy.order, user.email, false, '', '']]);
    sh.getRange(row, 13).insertCheckboxes();
    return { id: id, row: row, isNew: true };
  }); } catch (err) { trash_(added); throw err; }
  reviewsChanged_(it.key);
  if (saved.isNew) notifyReview_(it, stars, title, text, name, saved.row);
  return { ok: true, id: saved.id };
}

function reviewDelete_(user, body) {
  const r = reviewRows_().filter(function (x) { return x.key === String(body.key || '') && x.email === user.email; })[0];
  if (!r) return { ok: false, error: 'not_found' };
  reviewsSheet_(false).deleteRow(r.row);
  trash_(r.photos);
  reviewsChanged_(r.key);
  return { ok: true };
}

// One "Helpful" vote per customer per review. Customers can't vote for their own.
function reviewHelpful_(user, body) {
  const r = reviewRows_().filter(function (x) { return x.id === String(body.id || ''); })[0];
  if (!r) return { ok: false, error: 'not_found' };
  if (r.email === user.email) return { ok: false, error: 'own_review' };
  const me = voterId_(user);
  const votes = r.votes.filter(function (v) { return v !== me; });
  if (body.on) votes.push(me);
  reviewsSheet_(false).getRange(r.row, 15).setValue(votes.join(', '));
  CacheService.getScriptCache().remove('rv:' + r.key);
  return { ok: true, helpful: votes.length };
}

// Tells you about each new review. A failed email never stops the review.
function notifyReview_(it, stars, title, text, name, row) {
  try {
    const to = NOTIFY_EMAIL || Session.getEffectiveUser().getEmail();
    if (!to) return;
    const link = 'https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/edit#gid=' + reviewsSheet_(false).getSheetId() + '&range=A' + row;
    const plain = [stars + ' of 5 stars for ' + it.name + ', from ' + unescape_(name), '', unescape_(title), unescape_(text), '', 'It’s on the website now. Reply to it, or hide it if it’s spam, in the Reviews tab: ' + link];
    sendMail_({ to: to, name: 'Extrudo reviews', subject: 'New review: ' + stars + ' of 5 stars for ' + it.name, body: plain.join('\n') });
  } catch (err) {
    console.error('Review email failed: ' + err);
  }
}

/* ---------- Model files ---------- */

// Finds the customer's own order. Returns its row and how many models it has.
function findOwnOrder_(user, orderId) {
  if (!/^EX[A-Z0-9]{4,12}$/.test(String(orderId || ''))) return null;
  const sh = sheet_(ORDERS);
  const last = lastRow_(sh);
  if (last < 2) return null;
  const rows = sh.getRange(2, 1, last - 1, 8).getValues();
  for (let i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i][0]) === orderId) {
      if (String(rows[i][3]).toLowerCase() !== user.email) return null;
      return { sheet: sh, row: i + 2, items: String(rows[i][7]).split('\n').filter(String).length };
    }
  }
  return null;
}

// Starts saving one model file to the STL files folder, named after the order.
function fileStart_(user, body) {
  const order = findOwnOrder_(user, body.orderId);
  if (!order) return { ok: false, error: 'order_not_found' };
  const index = Math.floor(Number(body.index));
  const size = Math.floor(Number(body.size));
  if (!(index >= 0 && index < order.items)) return { ok: false, error: 'bad_file' };
  if (!(size > 84 && size <= MAX_FILE_BYTES)) return { ok: false, error: 'file_too_large' };

  const name = body.orderId + (order.items > 1 ? '-' + (index + 1) : '') + '.stl';
  DriveApp.getFolderById(STL_FOLDER_ID); // also gives this script permission to use Drive

  const meta = { name: name, parents: [STL_FOLDER_ID], description: 'Extrudo order ' + body.orderId + ', model ' + (index + 1) };
  // The upload link is made for the website's address, so the customer's
  // browser can send the file to Drive itself. If Drive won't make one, the
  // file comes through this script instead.
  let direct = true, res = null;
  try { res = startDriveUpload_(meta, size, SITE_ORIGIN); } catch (err) { res = null; }
  if (!res || res.getResponseCode() !== 200 || !locationOf_(res)) {
    direct = false;
    res = startDriveUpload_(meta, size, '');
  }
  const uri = locationOf_(res);
  if (res.getResponseCode() !== 200 || !uri) return driveFailure_('Drive upload start', res);

  CacheService.getScriptCache().put(uploadKey_(body.orderId, index), JSON.stringify({ uri: uri, size: size, name: name, email: user.email }), 21600);
  return { ok: true, chunkSize: CHUNK_BYTES, name: name, gzip: true, uploadUrl: direct ? uri : '' };
}

function startDriveUpload_(meta, size, origin) {
  const headers = {
    Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
    'X-Upload-Content-Type': 'application/octet-stream',
    'X-Upload-Content-Length': String(size)
  };
  if (origin) headers.Origin = origin;
  return UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name', {
    method: 'post',
    contentType: 'application/json; charset=UTF-8',
    headers: headers,
    payload: JSON.stringify(meta),
    muteHttpExceptions: true
  });
}

function locationOf_(res) {
  const h = res.getHeaders();
  return h['Location'] || h['location'] || '';
}

// The upload this customer started for one file, or an error to send back.
function savedUpload_(user, body) {
  const index = Math.floor(Number(body.index));
  const key = uploadKey_(body.orderId, index);
  const saved = CacheService.getScriptCache().get(key);
  if (!saved) return { error: { ok: false, error: 'upload_expired' } };
  const up = JSON.parse(saved);
  if (up.email !== user.email) return { error: { ok: false, error: 'order_not_found' } };
  return { key: key, up: up };
}

// How many bytes Drive holds, from the Range header of a 308 answer.
function receivedOf_(res) {
  const h = res.getHeaders();
  const m = /bytes=0-(\d+)/.exec(h['Range'] || h['range'] || '');
  return m ? Number(m[1]) + 1 : 0;
}

// Asks Drive how much of a file has arrived. When it's all there, links the
// file in the order's row. The website calls this after sending a file to
// Drive itself, and to carry on after an interruption.
function fileStatus_(user, body) {
  const s = savedUpload_(user, body);
  if (s.error) return s.error;
  if (s.up.linked) return { ok: true, done: true, name: s.up.name };
  const res = UrlFetchApp.fetch(s.up.uri, {
    method: 'put',
    headers: { 'Content-Range': 'bytes */' + s.up.size },
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code === 308) return { ok: true, done: false, received: receivedOf_(res) };
  if (code === 200 || code === 201) return finishUpload_(user, body, s, res);
  return driveFailure_('Drive upload check', res);
}

// Adds the finished file to the order's "Model files" cell, once.
function finishUpload_(user, body, s, res) {
  let id = '';
  try { id = JSON.parse(res.getContentText()).id || ''; } catch (err) { id = ''; }
  if (!id) {
    const files = DriveApp.getFolderById(STL_FOLDER_ID).getFilesByName(s.up.name);
    let newest = null;
    while (files.hasNext()) {
      const f = files.next();
      if (!newest || f.getDateCreated() > newest.getDateCreated()) newest = f;
    }
    if (!newest) return { ok: false, error: 'upload_failed', detail: 'Drive finished the upload but the file wasn’t found.' };
    id = newest.getId();
  }
  locked_(function () {
    const order = findOwnOrder_(user, body.orderId);
    if (order) addFileLink_(order.sheet, order.row, s.up.name, 'https://drive.google.com/file/d/' + id + '/view');
  });
  s.up.linked = true;
  CacheService.getScriptCache().put(s.key, JSON.stringify(s.up), 21600);
  return { ok: true, done: true, name: s.up.name };
}

// Receives one 8 MB piece of a file (compressed by the browser when it can)
// and passes it on to Drive. Used when the browser can't reach Drive itself.
function fileChunk_(user, body) {
  const s = savedUpload_(user, body);
  if (s.error) return s.error;
  const up = s.up;
  if (up.linked) return { ok: true, done: true, name: up.name };

  const offset = Math.floor(Number(body.offset));
  let bytes = Utilities.base64Decode(String(body.data || ''));
  if (body.gz) {
    try {
      bytes = Utilities.ungzip(Utilities.newBlob(bytes, 'application/x-gzip')).getBytes();
    } catch (err) {
      return { ok: false, error: 'gzip_failed' };
    }
    if (bytes.length !== Math.floor(Number(body.rawSize))) return { ok: false, error: 'gzip_failed' };
  }
  const end = offset + bytes.length;
  if (!(offset >= 0) || !bytes.length || end > up.size) return { ok: false, error: 'bad_file' };
  if (end < up.size && bytes.length % (256 * 1024) !== 0) return { ok: false, error: 'bad_file' };

  const res = UrlFetchApp.fetch(up.uri, {
    method: 'put',
    contentType: 'application/octet-stream',
    headers: { 'Content-Range': 'bytes ' + offset + '-' + (end - 1) + '/' + up.size },
    payload: bytes,
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code === 308) return { ok: true, done: false, received: receivedOf_(res) || end };
  if (code !== 200 && code !== 201) return driveFailure_('Drive upload piece', res);
  return finishUpload_(user, body, s, res);
}

// Logs Drive's answer (see Executions in Apps Script) and passes a short reason back.
function driveFailure_(step, res) {
  const text = res.getContentText();
  console.error(step + ' failed: ' + res.getResponseCode() + ' ' + text.slice(0, 500));
  let detail = '';
  try { detail = JSON.parse(text).error.message; } catch (err) { detail = text; }
  return { ok: false, error: 'upload_failed', status: res.getResponseCode(), detail: String(detail).slice(0, 200) };
}

function uploadKey_(orderId, index) {
  return 'up:' + orderId + ':' + index;
}

// Adds a linked file name on a new line in the order's "Model files" cell.
// If the name is already there (a file sent again), its link is updated instead.
function addFileLink_(sh, row, name, url) {
  const cell = sh.getRange(row, FILES_COLUMN);
  const old = cell.getRichTextValue();
  const oldText = old ? old.getText() : '';
  const lines = oldText ? oldText.split('\n') : [];
  const at = lines.indexOf(name);
  const text = at >= 0 ? oldText : (oldText ? oldText + '\n' + name : name);
  const start = at >= 0 ? lines.slice(0, at).join('\n').length + (at ? 1 : 0) : text.length - name.length;
  const b = SpreadsheetApp.newRichTextValue().setText(text);
  if (old) old.getRuns().forEach(function (r) {
    const u = r.getLinkUrl();
    if (u) b.setLinkUrl(r.getStartIndex(), r.getEndIndex(), u);
  });
  b.setLinkUrl(start, start + name.length, url);
  cell.setRichTextValue(b.build());
}

/* ---------- Upload self-test ---------- */

/**
 * Checks the model-file upload on its own. In the Apps Script editor, choose
 * testDriveUpload in the function list at the top, click Run, then read the
 * Execution log. It saves a small test file to the STL files folder exactly
 * the way the website does, step by step, then moves it to the bin.
 */
function testDriveUpload() {
  const step = function (name, ok, info) {
    console.log((ok ? 'OK      ' : 'FAILED  ') + name + (info ? ': ' + info : ''));
    return ok;
  };
  let folder;
  try {
    folder = DriveApp.getFolderById(STL_FOLDER_ID);
    step('1. Open the STL files folder', true, folder.getName());
  } catch (err) {
    return step('1. Open the STL files folder', false, String(err));
  }

  const size = 300 * 1024;
  const bytes = [];
  for (let i = 0; i < size; i++) bytes.push((i % 200) - 100);
  const meta = { name: 'EXTEST-upload-check.stl', parents: [STL_FOLDER_ID] };

  let start = null, direct = true;
  try { start = startDriveUpload_(meta, size, SITE_ORIGIN); } catch (err) { start = null; }
  if (!start || start.getResponseCode() !== 200 || !locationOf_(start)) {
    direct = false;
    start = startDriveUpload_(meta, size, '');
  }
  const uri = locationOf_(start);
  if (!step('2. Start a Drive upload', start.getResponseCode() === 200 && !!uri,
    (direct ? 'link for the website, ' : 'through this script only, ') + start.getResponseCode() + ' ' + start.getContentText().slice(0, 300))) return;

  // The browser compresses pieces; this checks the script can open them.
  const piece = Utilities.ungzip(Utilities.gzip(Utilities.newBlob(bytes.slice(0, 262144)))).getBytes();
  const first = UrlFetchApp.fetch(uri, {
    method: 'put', contentType: 'application/octet-stream',
    headers: { 'Content-Range': 'bytes 0-262143/' + size },
    payload: piece, muteHttpExceptions: true
  });
  if (!step('3. Send the first piece (compressed and opened again)', first.getResponseCode() === 308 && piece.length === 262144,
    first.getResponseCode() + ' ' + first.getContentText().slice(0, 300))) return;

  const check = UrlFetchApp.fetch(uri, { method: 'put', headers: { 'Content-Range': 'bytes */' + size }, muteHttpExceptions: true });
  if (!step('4. Ask Drive how much arrived', check.getResponseCode() === 308 && receivedOf_(check) === 262144,
    check.getResponseCode() + ', ' + receivedOf_(check) + ' bytes')) return;

  const last = UrlFetchApp.fetch(uri, {
    method: 'put', contentType: 'application/octet-stream',
    headers: { 'Content-Range': 'bytes 262144-' + (size - 1) + '/' + size },
    payload: bytes.slice(262144), muteHttpExceptions: true
  });
  if (!step('5. Send the last piece', last.getResponseCode() === 200 || last.getResponseCode() === 201,
    last.getResponseCode() + ' ' + last.getContentText().slice(0, 300))) return;

  const done = UrlFetchApp.fetch(uri, { method: 'put', headers: { 'Content-Range': 'bytes */' + size }, muteHttpExceptions: true });
  let id = '';
  try { id = JSON.parse(done.getContentText()).id || ''; } catch (err) { id = ''; }
  step('6. Ask Drive again once it is finished', done.getResponseCode() === 200 || done.getResponseCode() === 201,
    done.getResponseCode() + (id ? ', file found' : ', no file id (the script will look it up by name)'));

  const file = JSON.parse(last.getContentText());
  step('7. File saved in STL files', true, file.name);
  try {
    DriveApp.getFileById(file.id).setTrashed(true);
    step('8. Test file moved to the bin', true);
  } catch (err) {
    step('8. Move the test file to the bin', false, String(err));
  }
  console.log('Uploads to Drive work. If the website still says "Didn\'t upload", the website is calling an older version of this script.');
}

/* ---------- Helpers ---------- */

function sheet_(name) {
  const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(name);
  if (!sh) throw new Error('Missing tab: ' + name);
  return sh;
}

// Makes sure the tab has room for the given row.
function ensureRow_(sh, row) {
  const max = sh.getMaxRows();
  if (row > max) sh.insertRowsAfter(max, Math.max(200, row - max));
}

// Last row with an ID in column A. Columns worked out by formulas are ignored.
function lastRow_(sh) {
  const max = sh.getMaxRows();
  if (max < 2) return 1;
  const ids = sh.getRange(2, 1, max - 1, 1).getValues();
  let n = ids.length;
  while (n && ids[n - 1][0] === '') n--;
  return n + 1;
}

// Plain text only, and never a formula: a leading = + - or @ is escaped.
function clean_(v, max) {
  let s = String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max || 200);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function money_(v) {
  const n = Math.round(Number(v));
  return isFinite(n) && n >= 0 && n <= 10000000 ? n : null;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
