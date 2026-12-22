// Contas da precificação, com números fictícios conferidos à mão.
const fs = require('fs'), path = require('path'), assert = require('assert');
(async () => {
  const c = await import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(__dirname, '../js/admin/pricing-calc.js'), 'utf8')));
  const near = (a, b, e = 0.005) => assert(Math.abs(a - b) < e, `${a} ≠ ${b}`);
  const cfg = { ...c.DEFAULTS, revenue: 150000, fixed: [{ name: 'x', value: 30000 }], commission: 1, credit: Array(10).fill(2), debit: 1, anticipation: 1 };
  near(c.parseBR('100.000'), 100000); near(c.parseBR('1.234,56'), 1234.56); near(c.parseBR('2.5'), 2.5); near(c.parseBR('R$ 30'), 30);
  for (const x of ['', 'abc', '-5', '1,2,3']) assert(Number.isNaN(c.parseBR(x)), x);
  near(c.simples(cfg), 9.45); near(c.simples(cfg, true), 9.45 * 0.665);           // 1,8 mi: 10,7% − 22.500
  near(c.simples({ ...cfg, rbt12: 180000 }), 4); near(c.simples({ ...cfg, rbt12: 3600000 }), 11.875); near(c.simples({ ...cfg, simplesManual: 8 }), 8);
  near(c.creditFee(cfg, 1), 2.98); near(c.creditFee(cfg, 10), 7.39); near(c.worstFee(cfg), 7.39); near(c.fixedPct(cfg), 20);
  assert.equal(c.roundUp90(55.89), 55.9); assert.equal(c.roundUp90(55.9), 55.9); assert.equal(c.roundUp90(55.91), 56.9);
  // 20 + 9,45 + 1 + 7,39 + 15 = 52,84% → 30 / 0,4716 = 63,61
  assert.equal(c.suggest(cfg, 30, false), 63.9); assert(c.profitAt(cfg, 30, false, 63.9, c.worstFee(cfg)).pct >= 15);
  const be = c.breakEven(cfg, 30, false); const z = c.profitAt(cfg, 30, false, be, c.worstFee(cfg)).value; assert(z >= 0 && z < 0.01);
  // Com o desconto máximo, a venda no Pix deixa pelo menos os mesmos reais (antes das despesas fixas).
  const d = c.maxDiscount(cfg, false, 0), net = (p, f) => p * (1 - (9.45 + 1 + f) / 100); assert(net(100 - d, 0) >= net(100, 7.39) && net(99 - d, 0) < net(100, 7.39));
  near(c.unitCost({ ...cfg, buyExtra: 10 }, { total: 100, qty: 10 }, [{ total: 100 }, { total: 300 }], 40), 12.1);
  assert(c.missing(c.DEFAULTS)); assert.equal(c.missing(cfg), ''); assert(c.missing({ ...cfg, revenue: 35000 })); assert(c.missing({ ...cfg, revenue: 500000 }));
  console.log('PASS contas da precificação');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
