import assert from "node:assert/strict";
import { buildStats } from "../src/lib/stats.ts";
import { isNew } from "../src/lib/domain.ts";
import { buildBackfillEvents, deriveEventsFromRequirements } from "../src/lib/events.ts";

const now = "2026-10-21T04:00:00.000Z"; // Wednesday 12:00 Asia/Shanghai
const requirements = [];
function add(values) {
  const id = requirements.length + 1;
  requirements.push({
    id, teamId: "platform", title: `需求 ${id}`, description: "", priority: "medium", owner: "",
    expectedDate: null, stageId: "review", enteredAt: values.createdAt, blocked: false, blockReason: "",
    status: "active", source: "手工录入", externalId: null, createdBy: null, updatedBy: null,
    createdAt: values.createdAt, updatedAt: values.createdAt, releasedAt: null, cancelledAt: null, archivedAt: null,
    ...values,
  });
}
add({ createdAt: "2026-10-20T02:00:00.000Z" }); // 1: created this week
add({ createdAt: "2026-10-01T02:00:00.000Z", status: "released", releasedAt: "2026-10-19T02:00:00.000Z", stageId: "released" }); // 2: released this week
add({ teamId: "product", createdAt: "2026-09-01T02:00:00.000Z", status: "cancelled", cancelledAt: "2026-10-13T02:00:00.000Z", archivedAt: "2026-10-13T02:00:00.000Z", stageId: "design" }); // 3: cancelled last week
add({ teamId: "product", createdAt: "2026-09-20T02:00:00.000Z", priority: "high", expectedDate: "2026-10-10" }); // 4: overdue
add({ createdAt: "2026-10-18T15:59:59.999Z" }); // 5: last week, blocked last week only
add({ teamId: "data", createdAt: "2026-10-18T16:00:00.000Z", blocked: true, blockReason: "等待联调" }); // 6: this week, blocked now

const events = [
  { requirementId: 2, type: "released", createdAt: "2026-10-19T02:00:00.000Z", estimated: false },
  { requirementId: 3, type: "cancelled", createdAt: "2026-10-13T02:00:00.000Z", estimated: false },
  { requirementId: 5, type: "blocked", createdAt: "2026-10-14T02:00:00.000Z", estimated: false },
  { requirementId: 5, type: "unblocked", createdAt: "2026-10-15T02:00:00.000Z", estimated: false },
  { requirementId: 6, type: "blocked", createdAt: "2026-10-20T02:00:00.000Z", estimated: false },
];
const teams = [
  { id: "platform", name: "基础平台组", color: "purple" },
  { id: "product", name: "业务产品组", color: "blue" },
  { id: "data", name: "数据智能组", color: "teal" },
];

const weekly = buildStats({ requirements, events, teams, now, granularity: "week", periods: 12 });
assert.equal(weekly.buckets.length, 12);
assert.equal(weekly.current.key, "2026-10-19");
assert.equal(weekly.current.created, 2, "this week: Monday 00:00 included, last Sunday excluded");
assert.equal(weekly.current.released, 1);
assert.equal(weekly.current.cancelled, 0);
assert.equal(weekly.current.blocked, 1, "blocked counts distinct requirements, not events");
assert.equal(weekly.current.stock, 5, "cancelled requirement is archived and leaves in-flight stock");
assert.equal(weekly.current.overdue, 1);
assert.equal(weekly.current.net, 2);
assert.equal(weekly.previous.key, "2026-10-12");
assert.equal(weekly.previous.created, 1);
assert.equal(weekly.previous.cancelled, 1);
assert.equal(weekly.previous.blocked, 1);
assert.equal(weekly.previous.net, 0);
assert.equal(weekly.range.created, 6);
assert.equal(weekly.range.released, 1);
assert.equal(weekly.range.cancelled, 1);
assert.equal(weekly.range.blocked, 2, "both blocked requirements are distinct in the range");
assert.equal(weekly.range.archived, 0, "cancellations are not counted as archives");
assert.equal(weekly.range.stock, 5);
assert.equal(weekly.teams.find(team => team.teamId === "platform").created, 3);
assert.equal(weekly.teams.find(team => team.teamId === "product").created, 2);
assert.equal(weekly.teams.find(team => team.teamId === "data").created, 1);
assert.equal(weekly.hasEstimates, false);

// 预期达成率（按期望上线/完成日归集）：req4 期望 2026-10-10、未上线 → 上周已到期未达成
assert.equal(weekly.missingExpected, 4, "cancelled requirement is excluded from the missing-expected count");
assert.equal(weekly.current.expectedDue, 0);
assert.equal(weekly.current.expectedMet, 0);
assert.equal(weekly.current.expectedRatio, null);
assert.equal(weekly.buckets.find(bucket => bucket.key === "2026-10-05").expectedDue, 1);
assert.equal(weekly.buckets.find(bucket => bucket.key === "2026-10-05").expectedMet, 0);
assert.equal(weekly.buckets.find(bucket => bucket.key === "2026-10-05").expectedRatio, 0);
assert.equal(weekly.range.expectedDue, 1);
assert.equal(weekly.range.expectedMet, 0);
assert.equal(weekly.range.expectedRatio, 0);
assert.equal(weekly.teams.find(team => team.teamId === "product").expectedDue, 1);
assert.equal(weekly.teams.find(team => team.teamId === "product").expectedRatio, 0);

const monthly = buildStats({ requirements, events, teams, now, granularity: "month", periods: 6 });
assert.equal(monthly.buckets.length, 6);
assert.equal(monthly.current.key, "2026-10");
assert.equal(monthly.current.created, 4);
assert.equal(monthly.current.released, 1);
assert.equal(monthly.current.cancelled, 1);
assert.equal(monthly.current.blocked, 2);
assert.equal(monthly.current.overdue, 1);

// 逾期上线按实际上线日期统计：当期按 release date 归入周/月，全部优先级统计并单列高优子集。
const lateReleaseRequirements = [
  { ...requirements[0], id: 101, teamId: "platform", priority: "high", expectedDate: "2026-10-20", status: "released", stageId: "released", enteredAt: "2026-10-21T02:00:00.000Z", releasedAt: "2026-10-21T02:00:00.000Z" },
  { ...requirements[0], id: 102, teamId: "product", priority: "medium", expectedDate: "2026-10-13", status: "released", stageId: "released", enteredAt: "2026-10-14T02:00:00.000Z", releasedAt: "2026-10-14T02:00:00.000Z" },
  { ...requirements[0], id: 103, teamId: "platform", priority: "high", expectedDate: "2026-10-20", status: "released", stageId: "released", enteredAt: "2026-10-20T02:00:00.000Z", releasedAt: "2026-10-20T02:00:00.000Z" },
  { ...requirements[0], id: 104, teamId: "data", priority: "high", expectedDate: "2026-10-10", status: "active", releasedAt: null },
];
const lateWeekly = buildStats({ requirements: lateReleaseRequirements, events: [], teams, now, granularity: "week", periods: 3 });
assert.equal(lateWeekly.current.lateReleased, 1);
assert.equal(lateWeekly.current.lateReleasedHigh, 1);
assert.equal(lateWeekly.previous.key, "2026-10-12");
assert.equal(lateWeekly.previous.lateReleased, 1, "late launch belongs to the week of actual release");
assert.equal(lateWeekly.previous.lateReleasedHigh, 0, "medium-priority late launch is included in all-priority count");
assert.equal(lateWeekly.range.lateReleased, 2);
assert.equal(lateWeekly.range.lateReleasedHigh, 1);
assert.equal(lateWeekly.current.overdue, 1, "existing end-of-period high overdue stock remains separate");
assert.equal(lateWeekly.teams.find(team => team.teamId === "platform").lateReleased, 1);
assert.equal(lateWeekly.teams.find(team => team.teamId === "product").lateReleased, 1);
const lateMonthly = buildStats({ requirements: lateReleaseRequirements, events: [], teams, now, granularity: "month", periods: 2 });
assert.equal(lateMonthly.current.lateReleased, 2);
assert.equal(lateMonthly.current.lateReleasedHigh, 1);

const filtered = buildStats({ requirements, events, teams, now, granularity: "week", periods: 12, teamId: "product" });
assert.equal(filtered.buckets.reduce((total, bucket) => total + bucket.created, 0), 2);
assert.equal(filtered.teams.length, 1);
assert.equal(filtered.teams[0].teamId, "product");

// 需求统计「本期新建」包含已取消需求，工作台「本周新建」排除已取消需求；
// 推进中、已上线待归档、已归档在两边均计入，下周待启动在两边均排除。
const alignmentItems = [
  { ...requirements[0], id: 201, teamId: "platform", status: "active", stageId: "review", createdAt: "2026-10-19T02:00:00.000Z", archivedAt: null, releasedAt: null, cancelledAt: null },
  { ...requirements[0], id: 202, teamId: "platform", status: "active", stageId: "qa", createdAt: "2026-10-20T02:00:00.000Z", archivedAt: null, releasedAt: null, cancelledAt: null },
  { ...requirements[0], id: 203, teamId: "product", status: "released", stageId: "released", createdAt: "2026-10-19T03:00:00.000Z", releasedAt: "2026-10-20T05:00:00.000Z", archivedAt: null, cancelledAt: null },
  { ...requirements[0], id: 204, teamId: "product", status: "released", stageId: "released", createdAt: "2026-10-19T04:00:00.000Z", releasedAt: "2026-10-20T06:00:00.000Z", archivedAt: "2026-10-20T08:00:00.000Z", cancelledAt: null },
  { ...requirements[0], id: 205, teamId: "data", status: "cancelled", stageId: "design", createdAt: "2026-10-19T05:00:00.000Z", releasedAt: null, cancelledAt: "2026-10-20T04:00:00.000Z", archivedAt: "2026-10-20T04:00:00.000Z" },
  { ...requirements[0], id: 206, teamId: "data", status: "active", stageId: "review", createdAt: "2026-10-26T01:00:00.000Z", archivedAt: null, releasedAt: null, cancelledAt: null },
  { ...requirements[0], id: 207, teamId: "platform", status: "active", stageId: "review", createdAt: "2026-10-18T15:59:59.999Z", archivedAt: null, releasedAt: null, cancelledAt: null },
];
const alignmentStats = buildStats({ requirements: alignmentItems, events: [], teams, now, granularity: "week", periods: 4 });
assert.equal(alignmentStats.current.created, 5, "stats includes active + released + archived + cancelled created this week, excludes next-week scheduled");
assert.equal(alignmentItems.filter(item => isNew(item, now)).length, 4, "workbench includes active + released + archived, excludes cancelled and next-week scheduled");
const nonCancelledStats = buildStats({ requirements: alignmentItems.filter(item => item.status !== "cancelled"), events: [], teams, now, granularity: "week", periods: 4 });
assert.equal(nonCancelledStats.current.created, alignmentItems.filter(item => isNew(item, now)).length, "without this-week cancellations, workbench and stats created counts are identical");

const legacy = [{ ...requirements[3], releasedAt: null, status: "released", enteredAt: "2026-10-19T02:00:00.000Z" }];
const derived = deriveEventsFromRequirements([...requirements, ...legacy]);
assert.equal(derived.find(event => event.requirementId === 6 && event.type === "blocked").estimated, true);
assert.equal(derived.find(event => event.requirementId === 2 && event.type === "released").estimated, false);

// ── 预期达成率口径边界 ────────────────────────────────────────────────────
const expRequirements = [];
function addExp(values) {
  const id = expRequirements.length + 1;
  expRequirements.push({
    id, teamId: "platform", title: `预期需求 ${id}`, description: "", priority: "medium", owner: "",
    expectedDate: null, stageId: "review", enteredAt: values.createdAt, blocked: false, blockReason: "",
    status: "active", source: "手工录入", externalId: null, createdBy: null, updatedBy: null,
    createdAt: values.createdAt, updatedAt: values.createdAt, releasedAt: null, cancelledAt: null, archivedAt: null,
    ...values,
  });
}
addExp({ expectedDate: "2026-10-20", status: "released", stageId: "released", releasedAt: "2026-10-19T02:00:00.000Z", createdAt: "2026-10-01T02:00:00.000Z" }); // 按期上线
addExp({ expectedDate: "2026-10-20", status: "released", stageId: "released", releasedAt: "2026-10-21T02:00:00.000Z", createdAt: "2026-10-01T02:00:00.000Z" }); // 晚于期望日上线
addExp({ expectedDate: "2026-10-20", createdAt: "2026-10-01T02:00:00.000Z" }); // 期望日已过仍未上线
addExp({ expectedDate: "2026-10-21", status: "released", stageId: "released", releasedAt: "2026-10-20T02:00:00.000Z", createdAt: "2026-10-01T02:00:00.000Z" }); // 期望日当天到期，提前一天上线
addExp({ expectedDate: "2026-10-25", status: "released", stageId: "released", releasedAt: "2026-10-19T02:00:00.000Z", createdAt: "2026-10-01T02:00:00.000Z" }); // 提前上线但期望日未到 → 暂不计入
addExp({ expectedDate: "2026-10-25", createdAt: "2026-10-01T02:00:00.000Z" }); // 期望日未到 → 暂不计入
addExp({ expectedDate: "2026-10-20", status: "cancelled", stageId: "design", cancelledAt: "2026-10-19T02:00:00.000Z", archivedAt: "2026-10-19T02:00:00.000Z", createdAt: "2026-10-01T02:00:00.000Z" }); // 已取消 → 完全排除
addExp({ createdAt: "2026-10-01T02:00:00.000Z" }); // 未填期望日期 → 只计未填数
addExp({ expectedDate: "2026-09-30", createdAt: "2026-09-01T02:00:00.000Z" }); // 上上周期望日到期，未上线
addExp({ expectedDate: "2026-05-01", createdAt: "2026-04-01T02:00:00.000Z" }); // 期望日早于可见区间 → 不计入
addExp({ status: "cancelled", cancelledAt: "2026-10-19T02:00:00.000Z", archivedAt: "2026-10-19T02:00:00.000Z", createdAt: "2026-10-01T02:00:00.000Z" }); // 已取消且未填期望日期 → 不计未填数

const expStats = buildStats({ requirements: expRequirements, events: [], teams: [{ id: "platform", name: "基础平台组", color: "purple" }], now, granularity: "week", periods: 12 });
assert.equal(expStats.current.key, "2026-10-19");
assert.equal(expStats.current.expectedDue, 4, "due this week: A/B/C/D; early release E waits until 10-25");
assert.equal(expStats.current.expectedMet, 2, "A shipped before expected, D shipped before its due date today");
assert.ok(Math.abs(expStats.current.expectedRatio - 0.5) < 1e-9);
assert.equal(expStats.buckets.find(bucket => bucket.key === "2026-09-28").expectedDue, 1);
assert.equal(expStats.buckets.find(bucket => bucket.key === "2026-09-28").expectedMet, 0);
assert.equal(expStats.buckets.find(bucket => bucket.key === "2026-09-28").expectedRatio, 0);
assert.equal(expStats.buckets.find(bucket => bucket.key === "2026-10-12").expectedRatio, null, "nothing due → null ratio");
assert.equal(expStats.range.expectedDue, 5, "cancelled G and out-of-range J are excluded");
assert.equal(expStats.range.expectedMet, 2);
assert.ok(Math.abs(expStats.range.expectedRatio - 0.4) < 1e-9);
assert.equal(expStats.missingExpected, 1, "only H lacks an expected date among non-cancelled requirements");
assert.equal(derived.filter(event => event.type === "created").length, 7);

const backfilled = buildBackfillEvents(
  [{ ...requirements[3], status: "released", releasedAt: null, enteredAt: "2026-10-19T02:00:00.000Z" }],
  [{ requirementId: 4, action: "advance", detail: { status: "released" }, createdAt: "2026-10-19T02:00:00.000Z" }],
);
const exactRelease = backfilled.find(event => event.requirementId === 4 && event.type === "released");
assert.equal(exactRelease.estimated, false, "exact audit actions win over field estimates");
assert.equal(exactRelease.createdAt, "2026-10-19T02:00:00.000Z");
assert.equal(backfilled.filter(event => event.requirementId === 4 && event.type === "released").length, 1);

const estimateFlag = buildStats({
  requirements: [{ ...requirements[3], releasedAt: null, status: "released", enteredAt: "2026-10-19T02:00:00.000Z" }],
  events: [], teams, now, granularity: "week", periods: 12,
});
assert.equal(estimateFlag.hasEstimates, true);
assert.equal(estimateFlag.current.released, 1, "releasedAt falls back to enteredAt for legacy rows");
assert.deepEqual(estimateFlag.current.releasedIds, [4], "legacy released rows also populate drill-down releasedIds");
assert.equal(estimateFlag.releasedItems.length, 1);

// ── 上线数据下钻（团队对比 & 周期明细）────────────────────────────────────
assert.deepEqual(weekly.current.releasedIds, [2]);
assert.deepEqual(weekly.previous.releasedIds, []);
assert.deepEqual(weekly.teams.find(team => team.teamId === "platform").releasedIds, [2]);
assert.deepEqual(weekly.teams.find(team => team.teamId === "product").releasedIds, []);
assert.deepEqual(weekly.releasedItems.map(item => item.id), [2]);
for (const bucket of weekly.buckets) {
  assert.equal(bucket.releasedIds.length, bucket.released, `bucket ${bucket.key} releasedIds matches released count`);
}
for (const team of weekly.teams) {
  assert.equal(team.releasedIds.length, team.released, `team ${team.teamId} releasedIds matches released count`);
}

// 同一周期内多项上线（含已归档与未归档）按实际上线时间倒序返回，且与团队筛选联动
assert.deepEqual(
  alignmentStats.current.releasedIds,
  [204, 203],
  "both archived (204) and pending-archive (203) launches appear, ordered newest-first",
);
assert.deepEqual(alignmentStats.teams.find(team => team.teamId === "product").releasedIds, [204, 203]);
assert.deepEqual(alignmentStats.teams.find(team => team.teamId === "platform").releasedIds, []);
assert.deepEqual(alignmentStats.releasedItems.map(item => item.id), [204, 203]);

const filteredAlignment = buildStats({ requirements: alignmentItems, events: [], teams, now, granularity: "week", periods: 4, teamId: "platform" });
assert.deepEqual(filteredAlignment.current.releasedIds, [], "team filter scopes period drill-down IDs");
assert.deepEqual(filteredAlignment.releasedItems, []);

// ── 排除卡点后的预期达成率与归档率 ───────────────────────────────────────
function metricRequirement(id, values) {
  return {
    ...requirements[0], id, title: `指标需求 ${id}`, teamId: "platform", expectedDate: null,
    status: "active", stageId: "review", blocked: false, blockReason: "",
    createdAt: "2026-10-01T02:00:00.000Z", updatedAt: "2026-10-01T02:00:00.000Z",
    enteredAt: "2026-10-01T02:00:00.000Z", releasedAt: null, cancelledAt: null, archivedAt: null,
    ...values,
  };
}

// A 在本周期卡点，应从本周期及整个可见区间的新指标剔除；
// C 只在上一周期卡点，不应影响当前周期，但会影响可见区间。
const excludedBlockRequirements = [
  metricRequirement(301, { expectedDate: "2026-10-20", status: "released", stageId: "released", releasedAt: "2026-10-19T02:00:00.000Z" }),
  metricRequirement(302, { expectedDate: "2026-10-20" }),
  metricRequirement(303, { teamId: "product", expectedDate: "2026-10-20", status: "released", stageId: "released", releasedAt: "2026-10-19T02:00:00.000Z" }),
];
const excludedBlockEvents = [
  { requirementId: 301, type: "blocked", createdAt: "2026-10-19T01:00:00.000Z", estimated: false },
  { requirementId: 301, type: "unblocked", createdAt: "2026-10-19T01:30:00.000Z", estimated: false },
  { requirementId: 303, type: "blocked", createdAt: "2026-10-13T01:00:00.000Z", estimated: false },
  { requirementId: 303, type: "unblocked", createdAt: "2026-10-13T02:00:00.000Z", estimated: false },
];
const excludedBlockStats = buildStats({ requirements: excludedBlockRequirements, events: excludedBlockEvents, teams, now, granularity: "week", periods: 3 });
assert.equal(excludedBlockStats.current.expectedDue, 3, "original expected ratio keeps all due requirements");
assert.equal(excludedBlockStats.current.expectedMet, 2);
assert.equal(excludedBlockStats.current.expectedDueExcludingBlocked, 2, "current blocked A is removed from the denominator");
assert.equal(excludedBlockStats.current.expectedMetExcludingBlocked, 1, "current blocked A is removed from the numerator");
assert.equal(excludedBlockStats.current.expectedRatioExcludingBlocked, 0.5);
assert.ok(Math.abs(excludedBlockStats.current.expectedRatio - 2 / 3) < 1e-9, "original expected ratio is unchanged");
assert.equal(excludedBlockStats.range.expectedDueExcludingBlocked, 1, "A and C are both excluded from the visible range");
assert.equal(excludedBlockStats.range.expectedMetExcludingBlocked, 0);
assert.equal(excludedBlockStats.range.expectedRatioExcludingBlocked, 0);
assert.equal(excludedBlockStats.teams.find(team => team.teamId === "platform").expectedDueExcludingBlocked, 1);
assert.equal(excludedBlockStats.teams.find(team => team.teamId === "product").expectedDueExcludingBlocked, 0);
assert.equal(excludedBlockStats.teams.find(team => team.teamId === "product").expectedRatioExcludingBlocked, null, "empty eligible cohort renders as an empty ratio");

// 401 上线于上一周、归档于本周：上一周仍按期末快照为 0%，不会回溯；
// 404 是取消需求，不进入归档率的分子或分母。
const archiveRequirements = [
  metricRequirement(401, { status: "released", stageId: "released", releasedAt: "2026-10-13T02:00:00.000Z", archivedAt: "2026-10-20T02:00:00.000Z" }),
  metricRequirement(402, { status: "released", stageId: "released", releasedAt: "2026-10-20T02:00:00.000Z", archivedAt: "2026-10-20T03:00:00.000Z" }),
  metricRequirement(403, { teamId: "product", status: "released", stageId: "released", releasedAt: "2026-10-20T04:00:00.000Z" }),
  metricRequirement(404, { teamId: "product", status: "cancelled", stageId: "design", releasedAt: "2026-10-20T05:00:00.000Z", cancelledAt: "2026-10-20T06:00:00.000Z", archivedAt: "2026-10-20T06:00:00.000Z" }),
  metricRequirement(405, { teamId: "product", status: "released", stageId: "released", releasedAt: "2026-10-20T06:00:00.000Z", archivedAt: "2026-10-21T03:00:00.000Z" }),
];
const archiveStats = buildStats({ requirements: archiveRequirements, events: [], teams, now, granularity: "week", periods: 3 });
assert.equal(archiveStats.previous.key, "2026-10-12");
assert.equal(archiveStats.previous.archiveCohort, 1);
assert.equal(archiveStats.previous.archiveArchived, 0, "later archive does not change the prior period-end snapshot");
assert.equal(archiveStats.previous.archiveRatio, 0);
assert.equal(archiveStats.current.archiveCohort, 3, "cancelled release 404 is excluded from the cohort");
assert.equal(archiveStats.current.archiveArchived, 2);
assert.ok(Math.abs(archiveStats.current.archiveRatio - 2 / 3) < 1e-9);
assert.equal(archiveStats.range.archiveCohort, 4);
assert.equal(archiveStats.range.archiveArchived, 3, "range includes the later archive for its release cohort");
assert.equal(archiveStats.range.archiveRatio, 0.75);
assert.equal(archiveStats.teams.find(team => team.teamId === "platform").archiveRatio, 1);
assert.equal(archiveStats.teams.find(team => team.teamId === "product").archiveRatio, 0.5);
assert.equal(archiveStats.buckets.find(bucket => bucket.key === "2026-10-05").archiveRatio, null, "no release cohort means no archive rate");

console.log("STATISTICS BUCKET TESTS PASSED");
