'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const stats = require('../src/lib/stats.js');

test('stats：recordFill 归一化并追加，计数取非负整数', () => {
  const list = stats.recordFill([], {
    ts: '2026-11-20T08:00:00.000Z',
    host: 'HTTPS://Boards.Greenhouse.io:443/acme/',
    filled: 4.9,
    missing: -2,
    notFound: 'x'
  });
  assert.equal(list.length, 1);
  assert.equal(list[0].host, 'boards.greenhouse.io');
  assert.equal(list[0].filled, 4);
  assert.equal(list[0].missing, 0);
  assert.equal(list[0].notFound, 0);
  assert.equal(list[0].dryRun, false);
});

test('stats：超过 500 条从头部裁剪（旧的丢弃）', () => {
  let list = [];
  for (let i = 0; i < 505; i++) {
    list = stats.recordFill(list, { ts: new Date(1700000000000 + i * 1000).toISOString(), host: 'a.com', filled: 1 });
  }
  assert.equal(list.length, stats.MAX_ENTRIES);
  // 最早 5 条被裁掉
  assert.equal(list[0].ts, new Date(1700000000000 + 5 * 1000).toISOString());
});

test('stats：隐私红线——normalizeEntry 只保留白名单字段，字段值进不去', () => {
  const entry = stats.normalizeEntry({
    ts: '2026-11-20T08:00:00.000Z',
    host: 'zhipin.com',
    filled: 2,
    fullName: '张三',
    value: '13800001111',
    label: '手机号',
    url: 'https://zhipin.com/job/123?secret=token',
    filledItems: [{ key: 'phone', value: '13800001111' }]
  });
  assert.deepEqual(Object.keys(entry).sort(), stats.ALLOWED_KEYS.filter(k => entry[k] !== undefined).sort());
  const dumped = JSON.stringify(entry);
  assert.ok(!dumped.includes('张三'));
  assert.ok(!dumped.includes('13800001111'));
  assert.ok(!dumped.includes('secret'));
});

test('stats：aggregateByHost 计算成功率；filled+missing 为 0 时成功率为 null', () => {
  const list = [
    { ts: '2026-11-01T00:00:00Z', host: 'a.com', filled: 3, missing: 1 },
    { ts: '2026-11-02T00:00:00Z', host: 'a.com', filled: 4, missing: 0 },
    { ts: '2026-11-03T00:00:00Z', host: 'b.com', filled: 0, missing: 0, notFound: 2 },
    { ts: '2026-11-04T00:00:00Z', host: 'c.com', filled: 1, missing: 3, dryRun: true } // 干跑不计入
  ];
  const rows = stats.aggregateByHost(list);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].host, 'a.com');
  assert.equal(rows[0].count, 2);
  assert.equal(rows[0].successRate, 7 / 8);
  assert.equal(rows[1].host, 'b.com');
  assert.equal(rows[1].successRate, null);
});

test('stats：rateForHost 命中与未命中', () => {
  const list = [
    { ts: '2026-11-01T00:00:00Z', host: 'zhipin.com', filled: 3, missing: 1 }
  ];
  const hit = stats.rateForHost(list, 'https://www.zhipin.com/job_detail/1');
  // normalizeHost 处理的是 host 不是 url，传 url 归一化为 www.zhipin.com 不命中
  assert.equal(hit.count, 0);
  const hit2 = stats.rateForHost(list, 'zhipin.com');
  assert.equal(hit2.count, 1);
  assert.equal(hit2.successRate, 0.75);
});

test('stats：trend 近 N 天按日聚合，越界记录不计', () => {
  const now = new Date(2026, 10, 20, 12, 0, 0); // 2026-11-20 本地中午
  const list = [
    { ts: new Date(2026, 10, 20, 1, 0, 0).toISOString(), host: 'a.com', filled: 2, missing: 1 },
    { ts: new Date(2026, 10, 19, 23, 0, 0).toISOString(), host: 'a.com', filled: 1 },
    { ts: new Date(2026, 9, 1, 0, 0, 0).toISOString(), host: 'a.com', filled: 9 } // 30 天外
  ];
  const buckets = stats.trend(list, { now, days: 30 });
  assert.equal(buckets.length, 30);
  const last = buckets[buckets.length - 1];
  assert.equal(last.day, '11-20');
  assert.equal(last.filled, 2);
  assert.equal(last.missing, 1);
  assert.equal(buckets[buckets.length - 2].filled, 1);
  const total = buckets.reduce((s, b) => s + b.filled, 0);
  assert.equal(total, 3); // 10-01 那条被窗口排除
});

test('stats：statsViewModel 空数据与有数据', () => {
  const empty = stats.statsViewModel([]);
  assert.equal(empty.empty, true);
  assert.equal(empty.total, 0);

  const vm = stats.statsViewModel([
    { ts: new Date().toISOString(), host: 'a.com', filled: 2, missing: 0 }
  ]);
  assert.equal(vm.empty, false);
  assert.equal(vm.total, 1);
  assert.equal(vm.hosts[0].host, 'a.com');
  assert.equal(vm.bars.length, stats.TREND_DAYS);
  assert.ok(vm.bars.some(b => b.total > 0));
});

test('stats：exportStats 只导出计数，且过滤干跑', () => {
  const out = stats.exportStats([
    { ts: '2026-11-01T00:00:00Z', host: 'a.com', filled: 1, value: '不该出现' },
    { ts: '2026-11-02T00:00:00Z', host: 'a.com', filled: 1, dryRun: true }
  ]);
  assert.equal(out.entries.length, 1);
  assert.ok(!JSON.stringify(out).includes('不该出现'));
  assert.equal(out.schemaVersion, stats.STATS_VERSION);
});

test('stats：非法记录被丢弃，host 去端口去路径', () => {
  assert.equal(stats.normalizeEntry(null), null);
  assert.equal(stats.normalizeEntry('x'), null);
  const e = stats.normalizeEntry({ host: 'Example.COM:8443/path?q=1', filled: 1 });
  assert.equal(e.host, 'example.com');
});
