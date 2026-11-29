# 真实站点回归矩阵（0.9.0）

目的：mock E2E 全绿 ≠ 真实站点可填。本矩阵把「声称支持」的每个站点拆成可核对的行，
标注每一行的验证方式与状态。**登录态站点必须人工执行**（见 docs/MANUAL-TEST.md），
结果回填本表；发现 ✗ 就修规则或进 backlog，不允许「声称支持但没人验过」。

状态图例：✅ 已验证　⚠️ 部分字段可填　❌ 不可填　⬜ 待回归

## 矩阵（0.9.0 基线）

| 站点 | 适配方式 | 自动化覆盖 | 真实回归 | 备注 |
| --- | --- | --- | --- | --- |
| Greenhouse（公开职位页） | ATS 精确规则 | E2E mock 4 字段 + iframe 嵌入 | ✅ 2026-11-30 / 0.9.0：4 字段正确，未提交 | Robinhood 公开页；`boards.greenhouse.io` 实测跳转至 `job-boards.greenhouse.io` |
| Lever（公开职位页） | ATS 精确规则 | 无独立 fixture（走通用启发式） | ✅ 2026-11-30 / 0.9.0：姓名、邮箱、电话正确，未提交 | Veeva 公开页；通用启发式将 `fullName` 合并填入 `name` |
| Workday（公开职位页） | ATS 精确规则 + Shadow DOM | E2E mock 两层 shadow | ⚠️ 2026-11-30 / 0.9.0：基础 4 字段正确，但误填电话分机，未提交 | Adobe 公开页；本次 My Information 字段在主 DOM（未出现 Shadow DOM） |
| Boss 直聘（快速投递弹窗） | 站点规则（sites 隔离） | E2E mock 弹窗 3 字段 | ⬜ 待执行（需登录） | 重点：`.dialog` 容器约束在真实弹窗是否仍命中 |
| 智联招聘 | 站点规则 | smoke 字段样本 | ⬜ 待执行（需登录） | |
| 51job | 站点规则 | smoke 字段样本 | ⬜ 待执行（需登录） | |
| 拉勾 | 站点规则 | smoke 字段样本 | ⬜ 待执行（需登录） | |
| 猎聘 | 站点规则 | smoke 字段样本 | ⬜ 待执行（需登录） | |
| 组件库下拉（Moka / 北森 / 飞书 / 任一 antd 网申站） | 组件适配器（lib/widgets.js：antd v3、antd v4/v5、Element UI 2、Element Plus）+ widget-driver | E2E antd mock / element mock：学历 + 可搜索学校选中回读、无匹配记 failure、无残留弹层、提交计数 0 | ⬜ 待回归 | 迭代 9B。重点：弹层是否挂 body 且能被识别为「新出现」；可搜索下拉的远程搜索延迟是否在 1500ms 内；回读值是否与选项一致；填完页面无打开的弹层、未触发提交 |

## 执行方法

### 可自动化部分（公开页，无需登录）

公开页回归依赖目标站点的现网 DOM，**不进 `npm run e2e`**（离线红线：E2E 必须零外部资源）。
执行方式：本机加载 `dist/` 扩展 → 打开公开职位页 → popup「一键填充」→ 对照下表逐字段记录：

| 字段 | Greenhouse | Lever | Workday |
| --- | --- | --- | --- |
| 姓 / 名 | ✓ `first_name=三` / `last_name=张` | ✓ `name=张三`（页面只有 Full name） | ✓ `legalName--firstName=三` / `legalName--lastName=张` |
| 邮箱 | ✓ `email=zhangsan@example.com` | ✓ `email=zhangsan@example.com` | ✓ `emailAddress=zhangsan@example.com` |
| 电话 | ✓ `phone=13800138000` | ✓ `phone=13800138000` | 部分：`phoneNumber` 正确，但 `extension` 也误填同值（见下方问题清单） |
| 开放问题是否保持空（未开 AI 起草时） | ✓ 两个 `If you answered...` 开放问题均保持空 | ✓ / N/A：本页无开放问题文本框 | ✓ / N/A：My Information 无开放问题文本框 |
| 填充后是否未触发提交 | ✓ URL 不变、submit 事件 0 | ✓ URL 不变、submit 事件 0 | ✓ URL 不变、submit 事件 0 |

### 0.9.0 公开页实测记录（2026-11-30）

测试环境：本机 Chromium + `dist/` 扩展（0.9.0），通过真实 popup「一键填充当前页面」按钮执行。
测试简历经 `validateResume` 校验：姓 `张`、名 `三`、邮箱 `zhangsan@example.com`、电话 `13800138000`，
并含一条北京大学教育经历。全程未开 AI 起草、未点击站点提交/下一步按钮。

| 站点 / 用例 | 实际职位页 URL | 填充后截图 |
| --- | --- | --- |
| Greenhouse / JC7-RS-01 | <https://boards.greenhouse.io/robinhood/jobs/8379685> | [greenhouse-after.png](evidence/jc-7/greenhouse-after.png) |
| Lever / JC7-RS-02 | <https://jobs.lever.co/veeva/7aa28efd-044d-4a16-a6ea-c379fdeaf888/apply> | [lever-after.png](evidence/jc-7/lever-after.png) |
| Workday / JC7-RS-03 | <https://adobe.wd5.myworkdayjobs.com/en-US/external_experienced/job/XMLNAME-2027-MBA-University-Graduate---Product-Manager_R171900/apply/applyManually> | [workday-after.png](evidence/jc-7/workday-after.png) |

#### 问题清单（本单只记录，不修规则）

- **JC7-RS-03-P1 / Workday / 电话（⚠️ 部分）**：`Phone Number` 正确填入 `13800138000`，
  但 `Phone Extension` 也被填入同一号码；分机应留空。
  DOM：`id="phoneNumber--extension"`、`name="extension"`、`label="Phone Extension"`。
  期望 key：无（不应匹配任何简历字段；`phone` 应只落入 `id="phoneNumber--phoneNumber"` / `name="phoneNumber"`）。
  复现：打开上方 Adobe URL，等待 My Information 表单出现，点击 popup「一键填充当前页面」，向下滚动至 Phone 区域。

### 登录态部分（国内 5 站）

1. 登录目标站点，找到一个真实职位，打开投递表单/弹窗；
2. 按 `docs/MANUAL-TEST.md` 的清单逐项核对；
3. 每个字段记录 ✓/✗/部分；✗ 的字段把「输入框的 name/id/label + 期望 key」记下来，
   优先用「从当前页学习」生成用户规则兜底，同时开 backlog 项评估是否并入站点规则；
4. 回填本表（日期 + 版本号 + 结论）。

## 回归纪律

- 每次改 `lib/rules.js` 的站点规则或 `lib/field-matcher.js` 的打分逻辑后，本表里对应行**自动回到 ⬜**；
- 版本发布前：公开页 3 行必须非 ⬜；登录态行允许 ⬜ 但要在 release note 里明示；
- 「填充统计」（options 页）是按站点成功率的第一手数据：某站点成功率持续 < 50% 时，
  优先安排该站点的真实回归。
