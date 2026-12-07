const assert = require('assert');
const MT = require('../www/logic.js');
let n = 0;
function t(name, fn) { fn(); n++; console.log('ok -', name); }

t('BS anchors convert both ways', () => {
  const anchors = [
    ['2023-04-14', '2080-01-01'], ['2024-04-13', '2081-01-01'], ['2024-11-16', '2081-08-01'],
    ['2025-04-14', '2082-01-01'], ['2026-04-14', '2083-01-01'], ['2026-10-23', '2083-07-06']
  ];
  anchors.forEach(([ad, bs]) => {
    assert.strictEqual(MT.bsString(MT.adToBs(ad)), bs, ad);
    const p = bs.split('-').map(Number);
    assert.strictEqual(MT.bsToAd(p[0], p[1], p[2]), ad, bs);
  });
});

t('every day 2023-04-14 .. 2028-04-13 round-trips and days are consecutive', () => {
  let prev = null;
  for (let d = MT.adToDays('2023-04-14'); d <= MT.adToDays('2028-04-13'); d++) {
    const ad = MT.daysToAd(d);
    const b = MT.adToBs(ad);
    assert.ok(b, ad);
    assert.strictEqual(MT.bsToAd(b.y, b.m, b.d), ad);
    if (prev) {
      const ok = (b.y === prev.y && b.m === prev.m && b.d === prev.d + 1) ||
        (b.y === prev.y && b.m === prev.m + 1 && b.d === 1 && prev.d === MT.bsMonthLength(prev.y, prev.m)) ||
        (b.y === prev.y + 1 && b.m === 1 && b.d === 1 && prev.m === 12 && prev.d === MT.bsMonthLength(prev.y, 12));
      assert.ok(ok, ad);
    }
    prev = b;
  }
});

t('today (2026-12-04) in BS', () => {
  assert.strictEqual(MT.bsString(MT.adToBs('2026-12-04')), '2083-08-18');
  assert.strictEqual(MT.bsLabel('2026-12-04'), '18 Mangsir 2083');
});

t('out-of-range dates return null / fall back to AD', () => {
  assert.strictEqual(MT.adToBs('2020-01-01'), null);
  assert.strictEqual(MT.bsLabel('2020-01-01'), '2020-01-01');
  assert.strictEqual(MT.bsToAd(2083, 2, 33), null);
});

const accounts = [
  { id: 'a1', name: 'Cash', opening: 1000 },
  { id: 'a2', name: 'Bank', opening: 5000 }
];
const txs = [
  { id: '1', dateAD: '2026-12-01', type: 'In', amount: 500, category: 'Client Payment', account: 'Cash', status: 'Active' },
  { id: '2', dateAD: '2026-12-02', type: 'Out', amount: 200, category: 'Petrol/Vehicle', account: 'Cash', status: 'Active' },
  { id: '3', dateAD: '2026-12-02', type: 'Out', amount: 300, category: 'Other', account: 'Cash', status: 'Deleted' },
  { id: '4', dateAD: '2026-12-03', type: 'Out', amount: 1000, category: 'Transfer Out', account: 'Bank', status: 'Active' },
  { id: '5', dateAD: '2026-12-03', type: 'In', amount: 1000, category: 'Transfer In', account: 'Cash', status: 'Active' },
  { id: '6', dateAD: '2026-12-03', type: 'Out', amount: 50.5, category: 'Unknown Expense', account: 'Cash', status: 'Active' }
];

t('balances include transfers, skip deleted', () => {
  assert.strictEqual(MT.accountBalance(txs, accounts[0]), 1000 + 500 - 200 + 1000 - 50.5);
  assert.strictEqual(MT.accountBalance(txs, accounts[1]), 4000);
});

t('totals exclude transfers and deleted', () => {
  const r = MT.periodTotals(txs, '2026-12-01', '2026-12-31');
  assert.deepStrictEqual([r.in, r.out, r.net], [500, 250.5, 249.5]);
});

t('category breakdown and needs-sorting', () => {
  const b = MT.categoryBreakdown(txs, 'Out', null, null);
  assert.deepStrictEqual(b.map(x => x.category), ['Petrol/Vehicle', 'Unknown Expense']);
  assert.strictEqual(MT.needsSorting(txs).length, 1);
});

t('BS month grouping', () => {
  const m = MT.byBsMonth(txs);
  assert.strictEqual(m.length, 1);
  assert.strictEqual(m[0].month, '2083-08');
  assert.strictEqual(MT.bsMonthLabel('2083-08'), 'Mangsir 2083');
  assert.deepStrictEqual(MT.bsMonthRange('2083-08'), { from: '2026-11-17', to: '2026-12-15' });
});

t('balance check cases', () => {
  assert.deepStrictEqual(MT.planBalanceCheck(1000, 1000), { kind: 'match', diff: 0 });
  assert.deepStrictEqual(MT.planBalanceCheck(1000, 550), { kind: 'missing', diff: 450 });
  assert.deepStrictEqual(MT.planBalanceCheck(1000, 1300.25), { kind: 'extra', diff: 300.25 });
  assert.deepStrictEqual(MT.planBalanceCheck(0.1 + 0.2, 0.3), { kind: 'match', diff: 0 });
});

t('next due: weekly, monthly in BS (clamped to month length)', () => {
  assert.strictEqual(MT.nextDue('2026-12-04', 'Weekly'), '2026-12-11');
  assert.strictEqual(MT.nextDue('2026-12-04', 'Monthly'), MT.bsToAd(2083, 9, 18));
  // 2083-01-31 -> Jestha has 31 days; 2083-02-31 -> Ashadh has 32; Poush 30 -> clamp when day 32 not possible
  assert.strictEqual(MT.nextDue(MT.bsToAd(2083, 3, 32), 'Monthly'), MT.bsToAd(2083, 4, 31));
  assert.strictEqual(MT.nextDue('2026-12-04', 'None'), null);
});

t('notifications: due day and day before, future only', () => {
  const rem = [
    { id: 'r1', title: 'Rent', status: 'Open', dueAD: '2026-12-10', direction: 'To Pay', amount: 17785 },
    { id: 'r2', title: 'Old', status: 'Open', dueAD: '2026-12-01', direction: 'To Receive' },
    { id: 'r3', title: 'Done', status: 'Done', dueAD: '2026-12-20', direction: 'To Pay' },
    { id: 'r4', title: 'Tomorrow', status: 'Open', dueAD: '2026-12-05', direction: 'To Receive', person: 'Sukha Maya' }
  ];
  const now = new Date(2026, 11, 4, 14, 0, 0);
  const plan = MT.planNotifications(rem, now);
  assert.strictEqual(plan.length, 3); // r1 x2, r4 due day only? (day before is today 9AM = past)
  const ids = plan.map(p => p.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  assert.ok(plan.every(p => p.at > now));
  assert.ok(plan.every(p => p.id > 1 && p.id < 2147483647));
});

t('merge: remote wins unless dirty; unsynced local kept; removed remotely dropped', () => {
  const local = [{ id: 'a', v: 'local-a' }, { id: 'b', v: 'local-b' }, { id: 'c', v: 'local-c' }];
  const remote = [{ id: 'a', v: 'remote-a' }, { id: 'b', v: 'remote-b' }, { id: 'd', v: 'remote-d' }];
  const m = MT.mergeTable(local, remote, 'id', { b: 1 });
  const byId = Object.fromEntries(m.map(x => [x.id, x.v]));
  assert.deepStrictEqual(byId, { a: 'remote-a', b: 'local-b', d: 'remote-d' });
  const m2 = MT.mergeTable(local, remote, 'id', { b: 1, c: 2 });
  assert.strictEqual(m2.find(x => x.id === 'c').v, 'local-c');
});

t('merge for accounts/categories never drops local items missing from the Sheet', () => {
  const local = [{ name: 'A' }, { name: 'B' }];
  const m = MT.mergeTable(local, [], 'name', {}, true);
  assert.deepStrictEqual(m.map(x => x.name), ['A', 'B']);
});

t('loans and transfers are left out of income and expense, but change balances', () => {
  const acc = { id: 'a', name: 'Cash', opening: 1000 };
  const list = [
    { id: '1', dateAD: '2026-12-01', type: 'In', amount: 20000, category: 'Loan Taken', account: 'Cash', status: 'Active' },
    { id: '2', dateAD: '2026-12-02', type: 'Out', amount: 5000, category: 'Loan Repaid', account: 'Cash', status: 'Active' },
    { id: '3', dateAD: '2026-12-02', type: 'Out', amount: 3000, category: 'Loan Given', account: 'Cash', status: 'Active' },
    { id: '4', dateAD: '2026-12-03', type: 'In', amount: 1000, category: 'Loan Recovered', account: 'Cash', status: 'Active' },
    { id: '5', dateAD: '2026-12-03', type: 'In', amount: 700, category: 'Client Payment', account: 'Cash', status: 'Active' },
    { id: '6', dateAD: '2026-12-03', type: 'Out', amount: 200, category: 'Petrol/Vehicle', account: 'Cash', status: 'Active' }
  ];
  assert.strictEqual(MT.accountBalance(list, acc), 1000 + 20000 - 5000 - 3000 + 1000 + 700 - 200);
  const r = MT.periodTotals(list, null, null);
  assert.deepStrictEqual([r.in, r.out, r.net], [700, 200, 500]);
  assert.deepStrictEqual(MT.categoryBreakdown(list, 'In', null, null).map(x => x.category), ['Client Payment']);
  assert.deepStrictEqual(MT.byBsMonth(list).map(x => [x.in, x.out]), [[700, 200]]);
  assert.strictEqual(MT.isTransfer(list[0]), false);
  assert.strictEqual(MT.isNeutral(list[0]), true);
  assert.ok(MT.START_CATEGORIES.some(c => c.name === 'Loan Taken' && c.type === 'In'));
  assert.ok(MT.START_CATEGORIES.some(c => c.name === 'Loan Repaid' && c.type === 'Out'));
});

t('to receive / to pay totals, overdue and by person', () => {
  const rem = [
    { id: 'a', status: 'Open', direction: 'To Pay', amount: 20000, person: 'Wife', dueAD: '2026-12-20' },
    { id: 'b', status: 'Open', direction: 'To Pay', amount: 3500, person: 'Ram Store', dueAD: '2026-12-01' },
    { id: 'c', status: 'Open', direction: 'To Pay', amount: 1500, person: 'ram store ', dueAD: '2026-12-10' },
    { id: 'd', status: 'Open', direction: 'To Pay', amount: 15000, person: 'Sita', dueAD: '2026-12-31' },
    { id: 'e', status: 'Open', direction: 'To Receive', amount: 35000, person: 'Sukha Maya', dueAD: '2026-12-02' },
    { id: 'f', status: 'Open', direction: 'To Receive', amount: 12000, person: '', dueAD: '2026-12-15' },
    { id: 'g', status: 'Done', direction: 'To Pay', amount: 999, person: 'Wife', dueAD: '2026-11-01' },
    { id: 'h', status: 'Cancelled', direction: 'To Receive', amount: 999, person: 'X', dueAD: '2026-11-01' },
    { id: 'i', status: 'Open', direction: 'To Receive', amount: null, person: 'Bhola', dueAD: '2026-12-09' }
  ];
  const d = MT.duesSummary(rem, '2026-12-07');
  assert.strictEqual(d.pay, 40000);
  assert.strictEqual(d.receive, 47000);
  assert.strictEqual(d.net, 7000);
  assert.strictEqual(d.payOverdue, 3500);
  assert.strictEqual(d.receiveOverdue, 35000);
  assert.strictEqual(d.payCount, 4);
  assert.strictEqual(d.receiveCount, 2);
  assert.strictEqual(d.noAmount, 1);
  assert.deepStrictEqual(d.payPeople.map(p => [p.person, p.total]), [['Wife', 20000], ['Sita', 15000], ['Ram Store', 5000]]);
  assert.deepStrictEqual(d.receivePeople.map(p => p.person), ['Sukha Maya', 'No name']);
  assert.strictEqual(d.payPeople[0].nextDue, '2026-12-20');
  assert.deepStrictEqual([d.payPeople[2].count, d.payPeople[2].overdue, d.payPeople[2].nextDue], [2, 3500, '2026-12-01']);
  const z = MT.duesSummary([], '2026-12-07');
  assert.deepStrictEqual([z.pay, z.receive, z.net, z.payPeople.length], [0, 0, 0, 0]);
});

t('week starts on Sunday', () => {
  assert.strictEqual(MT.weekStart('2026-12-04'), '2026-11-29'); // Friday -> previous Sunday
  assert.strictEqual(MT.weekStart('2026-11-29'), '2026-11-29');
});

console.log('\n' + n + ' groups passed');
