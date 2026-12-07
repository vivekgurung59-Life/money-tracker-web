/* Money Tracker - pure logic (dates, balances, summaries, sync merge, reminders).
   No browser APIs here, so it can be tested in Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MT = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------------------------------------------------------- BS calendar */
  // Days in each BS month. 2080-2084 checked against known anchor dates
  // (2080-01-01 = 2023-04-14, 2081-01-01 = 2024-04-13, 2081-08-01 = 2024-11-16,
  //  2083-01-01 = 2026-04-14, 2083-07-06 = 2026-10-23). 2085+ is NOT verified yet.
  var BS_DATA = {
    2080: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
    2081: [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
    2082: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
    2083: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
    2084: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31],
    2085: [31, 32, 31, 32, 30, 31, 30, 30, 29, 30, 30, 30],
    2086: [30, 32, 31, 32, 31, 30, 30, 30, 29, 30, 30, 30],
    2087: [31, 31, 32, 31, 31, 31, 30, 30, 29, 30, 30, 30]
  };
  var BS_FIRST_YEAR = 2080, BS_LAST_YEAR = 2087, BS_VERIFIED_UNTIL = 2084;
  var BS_EPOCH_AD = '2023-04-14'; // 2080-01-01
  var BS_MONTHS = ['Baisakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin', 'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra'];

  function pad(n, w) { n = String(n); while (n.length < (w || 2)) n = '0' + n; return n; }
  function adToDays(s) { var p = String(s).split('-').map(Number); return Math.floor(Date.UTC(p[0], p[1] - 1, p[2]) / 86400000); }
  function daysToAd(n) { var d = new Date(n * 86400000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function addDaysAd(s, n) { return daysToAd(adToDays(s) + n); }
  var EPOCH_DAYS = adToDays(BS_EPOCH_AD);

  function bsMonthLength(y, m) { return BS_DATA[y] ? BS_DATA[y][m - 1] : null; }
  function bsSupported(y) { return !!BS_DATA[y]; }

  function adToBs(ad) {
    var n = adToDays(ad) - EPOCH_DAYS;
    if (!(n >= 0)) return null;
    for (var y = BS_FIRST_YEAR; y <= BS_LAST_YEAR; y++) {
      var months = BS_DATA[y];
      for (var m = 0; m < 12; m++) {
        if (n < months[m]) return { y: y, m: m + 1, d: n + 1 };
        n -= months[m];
      }
    }
    return null;
  }

  function bsToAd(y, m, d) {
    if (!BS_DATA[y] || m < 1 || m > 12 || d < 1 || d > BS_DATA[y][m - 1]) return null;
    var n = 0;
    for (var yy = BS_FIRST_YEAR; yy < y; yy++) for (var i = 0; i < 12; i++) n += BS_DATA[yy][i];
    for (var j = 0; j < m - 1; j++) n += BS_DATA[y][j];
    return daysToAd(EPOCH_DAYS + n + d - 1);
  }

  function bsString(b) { return b ? b.y + '-' + pad(b.m) + '-' + pad(b.d) : ''; }
  function bsMonthKey(b) { return b ? b.y + '-' + pad(b.m) : ''; }
  function bsLabel(ad) {
    var b = adToBs(ad);
    return b ? b.d + ' ' + BS_MONTHS[b.m - 1] + ' ' + b.y : ad;
  }
  function bsMonthLabel(key) { // '2083-08' -> 'Mangsir 2083'
    var p = String(key).split('-');
    return BS_MONTHS[Number(p[1]) - 1] + ' ' + p[0];
  }
  function bsWarning(ad) { var b = adToBs(ad); return !!(b && b.y > BS_VERIFIED_UNTIL); }

  /* ---------------------------------------------------------- misc helpers */
  function todayAd(now) {
    var d = now || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function nowIso(now) { return (now || new Date()).toISOString(); }
  function uid(prefix) {
    return prefix + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  function round2(x) { return Math.round((Number(x) + Number.EPSILON) * 100) / 100; }
  function weekdayOf(ad) { return new Date(adToDays(ad) * 86400000).getUTCDay(); } // 0 = Sunday
  function weekStart(ad) { return addDaysAd(ad, -weekdayOf(ad)); }

  var TRANSFER_IN = 'Transfer In', TRANSFER_OUT = 'Transfer Out', UNKNOWN = 'Unknown Expense';
  var LOAN_TAKEN = 'Loan Taken', LOAN_RECOVERED = 'Loan Recovered', LOAN_GIVEN = 'Loan Given', LOAN_REPAID = 'Loan Repaid';
  function isTransfer(t) { return t.category === TRANSFER_IN || t.category === TRANSFER_OUT; }
  // Money that moves but is not earned or spent: transfers between own accounts and loans.
  // They change account balances, but are left out of income, expense and profit totals.
  function isNeutral(t) {
    var c = t.category;
    return c === TRANSFER_IN || c === TRANSFER_OUT || c === LOAN_TAKEN || c === LOAN_RECOVERED || c === LOAN_GIVEN || c === LOAN_REPAID;
  }
  function isActive(t) { return t.status !== 'Deleted'; }
  function activeTx(list) { return list.filter(isActive); }

  /* ---------------------------------------------------------- balances */
  function accountBalance(txs, account) {
    var bal = Number(account.opening) || 0;
    txs.forEach(function (t) {
      if (!isActive(t) || t.account !== account.name) return;
      bal += t.type === 'In' ? Number(t.amount) : -Number(t.amount);
    });
    return round2(bal);
  }

  // expected = what the app thinks you have; actual = what you really have
  function planBalanceCheck(expected, actual) {
    var diff = round2(Number(actual) - Number(expected));
    if (diff === 0) return { kind: 'match', diff: 0 };
    if (diff < 0) return { kind: 'missing', diff: -diff };   // money is missing -> Unknown Expense
    return { kind: 'extra', diff: diff };                    // more than expected -> user fixes/adds entry
  }

  /* ---------------------------------------------------------- summaries */
  function inRange(t, from, to) { return (!from || t.dateAD >= from) && (!to || t.dateAD <= to); }

  function periodTotals(txs, from, to) {
    var r = { in: 0, out: 0 };
    txs.forEach(function (t) {
      if (!isActive(t) || isNeutral(t) || !inRange(t, from, to)) return;
      if (t.type === 'In') r.in += Number(t.amount); else r.out += Number(t.amount);
    });
    r.in = round2(r.in); r.out = round2(r.out); r.net = round2(r.in - r.out);
    return r;
  }

  function categoryBreakdown(txs, type, from, to) {
    var map = {};
    txs.forEach(function (t) {
      if (!isActive(t) || isNeutral(t) || t.type !== type || !inRange(t, from, to)) return;
      map[t.category] = (map[t.category] || 0) + Number(t.amount);
    });
    return Object.keys(map).map(function (k) { return { category: k, total: round2(map[k]) }; })
      .sort(function (a, b) { return b.total - a.total; });
  }

  function byBsMonth(txs) {
    var map = {};
    txs.forEach(function (t) {
      if (!isActive(t) || isNeutral(t)) return;
      var key = t.bsMonth || bsMonthKey(adToBs(t.dateAD));
      if (!key) return;
      var o = map[key] || (map[key] = { month: key, in: 0, out: 0 });
      if (t.type === 'In') o.in += Number(t.amount); else o.out += Number(t.amount);
    });
    return Object.keys(map).sort().reverse().map(function (k) {
      return { month: k, in: round2(map[k].in), out: round2(map[k].out) };
    });
  }

  // first and last AD day of a BS month key like '2083-08'
  function bsMonthRange(key) {
    var p = key.split('-').map(Number);
    var len = bsMonthLength(p[0], p[1]);
    if (!len) return null;
    return { from: bsToAd(p[0], p[1], 1), to: bsToAd(p[0], p[1], len) };
  }

  function needsSorting(txs) {
    return txs.filter(function (t) { return isActive(t) && t.category === UNKNOWN; });
  }

  /* ---------------------------------------------------------- to receive / to pay */
  // Open reminders that carry an amount. "To Receive" = money others owe you, "To Pay" = money you owe.
  function duesSummary(reminders, todayAd) {
    var r = {
      receive: 0, pay: 0, receiveOverdue: 0, payOverdue: 0, receiveCount: 0, payCount: 0, noAmount: 0,
      net: 0, receivePeople: [], payPeople: []
    };
    var maps = { receive: {}, pay: {} };
    reminders.forEach(function (x) {
      if (x.status !== 'Open') return;
      var side = x.direction === 'To Receive' ? 'receive' : (x.direction === 'To Pay' ? 'pay' : '');
      if (!side) return;
      var amt = Number(x.amount);
      if (!(amt > 0)) { r.noAmount++; return; }
      var overdue = !!(todayAd && x.dueAD && x.dueAD < todayAd);
      r[side] += amt; r[side + 'Count']++;
      if (overdue) r[side + 'Overdue'] += amt;
      var name = String(x.person || '').trim().replace(/\s+/g, ' ') || 'No name';
      var key = name.toLowerCase(); // "Ram Store" and "ram store" are the same person
      var p = maps[side][key] || (maps[side][key] = { person: name, total: 0, count: 0, overdue: 0, nextDue: '' });
      p.total += amt; p.count++;
      if (overdue) p.overdue += amt;
      if (x.dueAD && (!p.nextDue || x.dueAD < p.nextDue)) p.nextDue = x.dueAD;
    });
    ['receive', 'pay'].forEach(function (side) {
      r[side] = round2(r[side]); r[side + 'Overdue'] = round2(r[side + 'Overdue']);
      r[side + 'People'] = Object.keys(maps[side]).map(function (k) {
        var p = maps[side][k]; p.total = round2(p.total); p.overdue = round2(p.overdue); return p;
      }).sort(function (a, b) { return b.total - a.total; });
    });
    r.net = round2(r.receive - r.pay);
    return r;
  }

  /* ---------------------------------------------------------- reminders */
  function nextDue(dueAd, repeat) {
    if (repeat === 'Weekly') return addDaysAd(dueAd, 7);
    if (repeat === 'Monthly') {
      var b = adToBs(dueAd);
      if (b) {
        var y = b.y, m = b.m + 1;
        if (m > 12) { m = 1; y++; }
        var len = bsMonthLength(y, m);
        if (len) return bsToAd(y, m, Math.min(b.d, len));
      }
      return addDaysAd(dueAd, 30);
    }
    return null;
  }

  function hashInt(s) {
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return (h % 1000000000) + 100; // keep ids small and away from 1 (daily check)
  }

  // Notifications: 9 AM on the due day and 9 AM the day before, only if still in the future
  function planNotifications(reminders, now) {
    now = now || new Date();
    var out = [];
    reminders.forEach(function (r) {
      if (r.status !== 'Open' || !r.dueAD) return;
      var p = r.dueAD.split('-').map(Number);
      var base = hashInt(r.id) * 2;
      var kindWord = r.direction === 'To Receive' ? 'Receive' : 'Pay';
      var amt = r.amount ? ' Rs ' + Number(r.amount).toLocaleString('en-IN') : '';
      var who = r.person ? ' (' + r.person + ')' : '';
      var dueAt = new Date(p[0], p[1] - 1, p[2], 9, 0, 0);
      var dayBefore = new Date(p[0], p[1] - 1, p[2] - 1, 9, 0, 0);
      if (dueAt > now) out.push({ id: base, at: dueAt, title: 'Due today: ' + r.title, body: kindWord + amt + who });
      if (dayBefore > now) out.push({ id: base + 1, at: dayBefore, title: 'Due tomorrow: ' + r.title, body: kindWord + amt + who });
    });
    return out;
  }

  /* ---------------------------------------------------------- sync merge */
  // Remote (Google Sheet) wins unless the phone has a change not yet uploaded.
  // keepLocalOnly = true (accounts, categories): never drop something the Sheet lacks;
  // transactions and reminders: a row removed from the Sheet is removed here too.
  function mergeTable(local, remote, keyField, dirtyMap, keepLocalOnly) {
    dirtyMap = dirtyMap || {};
    var remoteByKey = {};
    remote.forEach(function (r) { remoteByKey[r[keyField]] = r; });
    var out = [];
    var seen = {};
    local.forEach(function (l) {
      var k = l[keyField];
      if (dirtyMap[k]) { out.push(l); seen[k] = true; return; }
      if (remoteByKey[k]) { out.push(remoteByKey[k]); seen[k] = true; }
      else if (keepLocalOnly) { out.push(l); seen[k] = true; }
      // else: not dirty and gone from the Sheet -> removed there, drop it here
    });
    remote.forEach(function (r) { if (!seen[r[keyField]]) out.push(r); });
    return out;
  }

  /* ---------------------------------------------------------- defaults */
  var START_CATEGORIES = [
    { name: 'Client Payment', type: 'In', active: 'Yes' }, { name: 'Salary', type: 'In', active: 'Yes' },
    { name: 'Staff Salary', type: 'Out', active: 'Yes' }, { name: 'Room Rent', type: 'Out', active: 'Yes' },
    { name: 'Petrol/Vehicle', type: 'Out', active: 'Yes' }, { name: 'Education', type: 'Out', active: 'Yes' },
    { name: 'Food & Groceries', type: 'Out', active: 'Yes' }, { name: 'Personal', type: 'Out', active: 'Yes' },
    { name: 'Ads & Professional Fees', type: 'Out', active: 'Yes' }, { name: 'Other', type: 'Out', active: 'Yes' },
    { name: UNKNOWN, type: 'Out', active: 'Yes' },
    { name: TRANSFER_OUT, type: 'Out', active: 'Yes' }, { name: TRANSFER_IN, type: 'In', active: 'Yes' },
    { name: LOAN_TAKEN, type: 'In', active: 'Yes' }, { name: LOAN_RECOVERED, type: 'In', active: 'Yes' },
    { name: LOAN_GIVEN, type: 'Out', active: 'Yes' }, { name: LOAN_REPAID, type: 'Out', active: 'Yes' }
  ];
  var START_ACCOUNTS = [
    { id: 'acc-cash', name: 'Cash', type: 'Cash', holder: '', bank: '', last4: '', opening: 0, active: 'Yes' },
    { id: 'acc-bank', name: 'Bank', type: 'Bank', holder: '', bank: '', last4: '', opening: 0, active: 'Yes' },
    { id: 'acc-ewallet', name: 'eWallet', type: 'Wallet', holder: '', bank: '', last4: '', opening: 0, active: 'Yes' }
  ];

  return {
    BS_MONTHS: BS_MONTHS, BS_FIRST_YEAR: BS_FIRST_YEAR, BS_LAST_YEAR: BS_LAST_YEAR, BS_VERIFIED_UNTIL: BS_VERIFIED_UNTIL,
    pad: pad, adToDays: adToDays, daysToAd: daysToAd, addDaysAd: addDaysAd,
    bsMonthLength: bsMonthLength, bsSupported: bsSupported, adToBs: adToBs, bsToAd: bsToAd,
    bsString: bsString, bsMonthKey: bsMonthKey, bsLabel: bsLabel, bsMonthLabel: bsMonthLabel, bsWarning: bsWarning,
    todayAd: todayAd, nowIso: nowIso, uid: uid, round2: round2, weekStart: weekStart,
    TRANSFER_IN: TRANSFER_IN, TRANSFER_OUT: TRANSFER_OUT, UNKNOWN: UNKNOWN,
    LOAN_TAKEN: LOAN_TAKEN, LOAN_RECOVERED: LOAN_RECOVERED, LOAN_GIVEN: LOAN_GIVEN, LOAN_REPAID: LOAN_REPAID,
    isTransfer: isTransfer, isNeutral: isNeutral, isActive: isActive, activeTx: activeTx, duesSummary: duesSummary,
    accountBalance: accountBalance, planBalanceCheck: planBalanceCheck,
    periodTotals: periodTotals, categoryBreakdown: categoryBreakdown, byBsMonth: byBsMonth,
    bsMonthRange: bsMonthRange, needsSorting: needsSorting,
    nextDue: nextDue, hashInt: hashInt, planNotifications: planNotifications,
    mergeTable: mergeTable, START_CATEGORIES: START_CATEGORIES, START_ACCOUNTS: START_ACCOUNTS
  };
});
