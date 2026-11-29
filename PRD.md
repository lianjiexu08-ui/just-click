# JustClick — 一键求职填充 Chrome 插件

定位：求职者填表太痛苦——每个 ATS（Greenhouse/Lever/Workday…）表单结构都不同。JustClick 让用户"只点一下"就把常用字段填完。

## MVP 范围（本次交付）
1. Chrome MV3 插件骨架：popup + content script + options 页
2. 简历数据：JSON schema（姓名/邮箱/电话/地址/链接/经历摘要），options 页表单编辑 + 导出/导入 JSON
3. 字段识别引擎（content script）：
   - 通用启发式：label/placeholder/aria/name/id 语义匹配（中英文词库：姓名、邮箱、电话、城市…）
   - 基础 ATS 适配：Greenhouse、Lever、Workday 三家的常见选择器
4. 一键填充：popup 点击 → 填充当前页可见字段 → 已填字段高亮 2 秒 → 完成通知（缺哪些字段）
5. 不做（后续迭代）：学习式自定义映射、7 ATS 全覆盖、TypeSafe 语义匹配、多简历切换

## 验收标准
- 加载插件后，在 Greenhouse/Lever 任一公开职位页点击 JustClick，姓名/邮箱/电话自动填入并高亮
- options 页保存的数据持久化（chrome.storage.local）
- npm run build 产出 dist 可加载；npm test 通过（字段识别引擎单元测试）

---

# 迭代 2：用户自定义（反过拟合）

## 动机
迭代 1 的 ATS 精确规则 + 中英文字典是对**已知表单的过拟合**。真实世界表单长尾巨大（公司内部 ATS、冷门站点、非标准命名），必须让用户能显式"教"插件，而不是继续堆硬编码规则。

## 需求 1：自定义简历字段
用户不局限于内置 7 个 key（fullName/firstName/lastName/email/phone/city/address），可添加任意字段：
- options 页「简历字段」区：新增/编辑/删除自定义字段（key 自动 slug 化、label 必填、value 自由文本）
- 例：`expected_salary`（期望薪资）、`portfolio`（作品集链接）、`available_date`（到岗时间）
- 识别引擎的匹配目标集合 = 内置 key ∪ 用户自定义 key（matchForm/detectFieldType 接受动态 key 集合，禁止把自定义 key 硬编码进字典）

## 需求 2：用户自定义映射规则（核心）
数据模型（chrome.storage，schemaVersion 升 2）：
```json
{
  "fieldRules": [{
    "id": "uuid",
    "match": { "attrs": ["name", "id"], "pattern": "expected_salary", "matchType": "contains" },
    "target": "expected_salary",
    "scope": { "sitePattern": "" },
    "enabled": true,
    "source": "manual",
    "createdAt": "ISO", "hitCount": 0
  }]
}
```
- `matchType`：exact / prefix / contains / regex（regex 长度 ≤200 且要 try/catch 失效防护）
- `attrs`：在 id / name / label / placeholder / aria-label 中任选若干
- `scope.sitePattern`：可选站点限制（对 location.href 做 contains 匹配；空 = 全站）
- 规则可禁用/删除/编辑

## 引擎优先级（必须实现）
1. **用户规则**（source=manual 优先于 learned；同分取 hitCount 高者）→ confidence 1.0
2. ATS 精确规则（迭代 1 的 ATS_RULES）
3. 内置字典启发式
用户规则命中即短路返回——用户显式教的永远压过猜测。

## 需求 3：从当前页学习
popup 增加「从当前页学习」按钮：
1. 向 content script 发消息，抓取当前页全部可见可填控件（input/select/textarea）
2. popup 列出字段清单（label + attr 样本 + 建议选择器）
3. 用户逐个下拉选择目标字段（内置 key / 自定义 key / 忽略）
4. 保存为 source=manual 的规则（含 sitePattern = 当前站点域名，可选去掉）
被引擎误填的字段，用户通过这个流纠正一次，之后全站/全页生效。

## 验收标准（全部必须）
1. options 页添加自定义字段「期望薪资」后，含 `name=expected_salary` 输入框的模拟表单能被填上该值
2. 添加规则 `name contains salary → expected_salary` 后，单测验证：该规则**覆盖**内置引擎的误判（构造一个内置字典会判错的用例）
3. 禁用该规则后引擎回退内置行为
4. 「从当前页学习」流：对模拟 DOM（jsdom 或手写 DOM stub 不引入重依赖——用现有测试基建）扫描出字段清单并生成规则
5. 原有 39 个测试不回归；新增测试 ≥ 8 个（规则 CRUD、优先级、regex 防护、sitePattern、学习流、自定义字段 slug 化）
6. `npm test`、`npm run smoke`、`npm run build` 全绿

---

# 迭代 3：简历模板 + 填充报告 + 待填补充

## 场景
用户手里是一份 PDF 简历（如「姓名-个人简历-手机号-专业.pdf」）。他要的不是"解析 PDF"，而是：
1. 照着一份**简单模板**把常用项录一次（分组合理、别让用户面对裸 JSON）
2. 每次填充后清楚**填了什么、什么没填**
3. 没填的项形成**待填清单**，当场就能补充并补填，不用翻设置页

## 需求 1：简历模板（options 页重构）
模板分三组，内置推荐字段 + 用户自定义项混合展示：
- **基本信息**：姓氏、名、姓名全名（姓+名自动拼接可改）、邮箱、电话、城市、详细地址
- **求职意向**（预置自定义示例，可删）：期望职位、期望薪资、到岗时间
- **教育与其他**：学校、专业、学历、毕业年份、工作年限、经历摘要、作品集链接
交互要求：
- 每项一行：label + 输入框，失焦即保存（防抖 ≤500ms），无需"保存"按钮；显示"已保存 ✓"微提示
- 「+ 添加自定义项」按钮：label 必填、key 自动 slug（中文用 pinyin 首拼或确定性哈希，与迭代 2 的 slug 规则一致）、可删除（内置字段不可删只能清空）
- 顶部工具条：导出 JSON / 导入 JSON（覆盖前确认）
- 完整度指示：已填 x/总数，分组维度显示进度条

## 需求 2：填充报告（popup 结果页重构）
填充执行后，popup 按三个区块渲染（替代现在的单行提示）：
- **已填 N 项**：每项显示「字段 label = 值」（值超 20 字截断，点击展开）
- **待填 M 项**（表单匹配到但简历没值）：每项一行 = 字段 label + **内联输入框 + 「补填」按钮**
  - 补填动作：写入简历存储（该字段若有则覆盖，无则作为自定义字段创建）→ 立即让 content script 填该输入框 → 该项移入"已填"
- **未匹配 K 项**（简历有值但页面没有对应输入框）：折叠显示，默认收起
- 报告底部：「复制报告」按钮（导出为文本，便于粘贴给团队/记录）

## 需求 3：待填项持久化（跨页面携带）
- 报告中的待填项若用户没当场补，存入 `pendingItems`（chrome.storage，按字段 key 去重，含来源站点域名+时间）
- popup 顶部若有待填项，显示「你有 N 个待填项（上次来自 xxx.com）」，点击展开可补值或忽略
- 补值后自动从 pendingItems 移除；options 页也显示同一份清单（与模板对应字段联动）

## 边界与约束
- 不做 PDF 解析（后续迭代），模板手填 + JSON 导入导出已覆盖核心流
- 内联补填不得自动提交任何表单（只填值不点提交按钮——安全底线不变）
- 姓/名拼接：fullName 为空时自动 = lastName + firstName，用户可手动改，改后不再自动覆盖

## 验收标准（全部必须）
1. options 按三组渲染模板，失焦保存（单测：防抖保存与完整度计数）
2. 添加自定义项「期望薪资」后出现在模板第三组，slug 化 key 稳定（同 label 两次添加不产生两个 key）
3. 模拟表单填充后 popup 报告三区块数据正确（单测直接断言报告对象结构：filled/missing/unmatched）
4. 内联补填：单测验证补值写入存储 + 生成增量填充指令（不触发提交）
5. pendingItems：未补的待填项跨"会话"存活（单测用存储 stub 验证持久化与去重）
6. fullName 自动拼接逻辑与手动改写保护（单测）
7. 迭代 1/2 全部测试不回归；新增测试 ≥ 10；`npm test`/`npm run smoke`/`npm run build` 全绿

---

# 迭代 4：AI 简历导入（BYOK：baseURL + API Key + 上传简历自动解析）

## 场景
用户手里是 PDF 简历。手动填模板仍嫌麻烦。给他：自己配一个 OpenAI 兼容接口（baseURL + API Key + 模型名），上传 PDF → AI 抽取成结构化字段 → 预览确认 → 写入简历 → 之后照常一键填表。

## 需求 1：AI 供应商设置（options 新增「AI 简历导入」区）
- 三个输入：`baseURL`（默认 `https://api.deepseek.com/v1`，含 /v1）、`apiKey`（password 型，存储于 chrome.storage.local，仅发往用户配置的 baseURL）、`model`（文本框，如 deepseek-chat）
- 「测试连接」按钮：发一个 max_tokens=8 的请求，2 秒内显示 ✓ 模型名 / ✗ 原因（网络/401/404/CORS）
- 明示隐私一行字：「简历文本只发送到你配置的接口地址」
- 设置独立于简历数据保存；key 输入后显示为 ●●●，可清除

## 需求 2：上传与文本提取
- 文件选择器接受 `.pdf,.txt`，以及拖拽到虚线框；另提供「粘贴文本」多行框（无文件时的兜底）
- PDF 提取：**vendor 化 pdf.js**（Apache-2.0）——`vendor/pdfjs/` 提交进仓库（pdf.min.mjs + pdf.worker.min.mjs），`build.mjs` 拷贝到 `dist/vendor/`，options 页用动态 import 加载（MV3 禁止远程代码，**严禁 CDN**）
- 提取为纯函数 `extractPdfText(arrayBuffer): Promise<string>`（逐页拼接，页间 \n）；worker 路径用 chrome.runtime.getURL 指向 dist 内资源
- 文本超 30000 字符截断（提示已截断）

## 需求 3：AI 结构化解析
- 纯函数 `buildPrompt(fieldSpecs, text)`：fieldSpecs = 当前全部字段（内置 + 用户自定义，含 label 与说明：姓/名分开、期望薪资带单位等），要求「只输出 JSON 对象，key 为字段 key，值为字符串，不确定的字段省略，禁止编造」
- 请求：POST {baseURL}/chat/completions，`response_format: {type:"json_object"}`（部分兼容端点不支持——失败则自动重试一次不带该参数），temperature 0
- 纯函数 `parseAiResume(json, fieldSpecs)`：容错解析（剥 ```json 围栏、JSON.parse 失败时提取首个 {...} 块）、未知 key 忽略、值转字符串 trim、空值丢弃
- 结果进入**预览表**：每行 = 字段 label + AI 值（可编辑）+ 来源置信提示；「确认写入」才落库，可勾选跳过某些行；与现有简历值合并策略：默认「AI 为空不覆盖已有值」，预览中每行可切换覆盖
- key 不存在/未配时，导入区显示引导而非报错堆栈

## 需求 4：解析后直接可填
写入成功后提示「可到任意申请页一键填充」；不自动打开页面（保持用户控制）。

## 边界与安全
- 扫描件（图片型 PDF）提取为空文本 → 明确提示「该 PDF 无文本层，可能是扫描件，请用粘贴文本方式」
- API 错误分类展示：网络失败 / 401 key 无效 / 404 路径或模型不存在 / 429 限流 / 响应非 JSON
- 不自动提交任何表单（底线不变）；不在日志/console 打印 apiKey 与完整简历文本
- MVP 不做：流式输出、多文件批量、docx（后续迭代）

## 验收标准（全部必须）
1. `buildPrompt` 单测：包含全部字段 label 与「只输出 JSON」约束、text 截断到 30000
2. `parseAiResume` 单测 ≥6：正常 JSON / ```json 围栏 / 前后杂质文本 / 未知 key 忽略 / 数字值转字符串 / 空值丢弃
3. `extractPdfText` 无法在 node 直测（依赖 DOM），但须提供 `chunkText(text, 30000)` 纯函数并单测边界（空串/恰好在限/超限）
4. 设置持久化：save/load round-trip 单测（storage stub），apiKey 不出现在任何 console/日志输出（单测断言 console 调用参数不含 key）
5. 测试连接按钮：mock fetch 三分支（200/401/网络错误）单测
6. build 后 `dist/vendor/pdfjs/` 存在且 manifest/web_accessible 资源不含远程 URL；grep 全仓库无 CDN 链接
7. 迭代 1-3 全部测试不回归；新增测试 ≥ 10；`npm test`/`npm run smoke`/`npm run build` 全绿

---

# 迭代 5：真实可用性——iframe / Shadow DOM / 中国求职站点

## 审计结论（为什么是这三个）
迭代 1-4 的引擎与 AI 链路已验证，但对着真实站点有致命缺口：
1. `manifest.json` 的 `content_scripts.all_frames=false`——**Greenhouse/Lever 的申请表单就是 iframe 嵌入的**，脚本根本注入不进去，「支持 Greenhouse」目前名存实亡；
2. content.js 完全没有 shadowRoot 遍历——**Workday 全系大量使用 Shadow DOM**，同样填不进；
3. 只有 greenhouse/lever/workday 三套规则——用户场景（中文简历/手机号/期望薪资）明显是国内求职，**Boss直聘/智联/51job/拉勾/猎聘零适配**。

## 需求 1：iframe 表单支持（all_frames）
- manifest `all_frames: true`（matches 不变 http/https 全站）
- popup 填充流：向 active tab 的**所有 frame** 广播（chrome.tabs.sendMessage 带 frameId 或逐 frame 发送），content script 各自收集+填充；**聚合报告**：每个 frame 返回 {frameUrl: 域名+路径, assignments, missing, notFound}，popup 合并去重（跨 frame 的同 key missing 只显示一次，标注来源站点）
- 「从当前页学习」同样遍历所有 frame
- 主 frame 与子 frame 都无字段时才显示「未发现可填字段」

## 需求 2：Shadow DOM 穿透
- 字段收集递归遍历 `shadowRoot`（含多层嵌套 shadow），收集时记录 `shadowPath`（宿主选择器链）；填充时按原路径重新定位（不能缓存元素引用跨消息——popup 触发是两条消息，要重新查询）
- `isExcluded` 判断在 shadow 内同样生效（type=password 排除、隐藏排除）
- 单测：jsdom 不支持 shadowRoot，用最小 DOM stub（构造带 shadowRoot 属性的假对象树）验证遍历与路径重建逻辑

## 需求 3：中国求职站点适配
- 新增 ATS 精确规则（基于公开 DOM 结构）：
  - `zhipin.com`（Boss直聘快速投递弹窗：name/phone/email + .dialog 容器）
  - `zhaopin.com`（智联投递弹窗）
  - `51job.com`（前程无忧申请表）
  - `lagou.com`（拉勾投递）
  - `liepin.com`（猎聘）
- 中文词库扩展（DICTIONARY）：期望薪资（薪资/待遇/月薪/年薪）、到岗时间（到岗/入职时间/上岗）、学历（学历/教育程度）、学校（学校/院校/毕业院校）、专业（专业/方向）、工作年限（工作年限/工作经验/年经验）
- 中文 select 值匹配：本科/硕士/大专 等（值匹配大小写不敏感 + 包含式）；「一周内/随时/一个月内」到岗语义归一到原文直填
- 每个站点规则在 smoke 里配一个「字段样本 → 期望 key」用例（Boss直聘 phone 弹窗必测）

## 验收标准（全部必须）
1. manifest all_frames=true；popup 聚合多 frame 报告（单测：两个 frame 结果合并去重）
2. shadow 遍历单测（stub DOM 树）：嵌套 2 层 shadow 可收集、路径重建后能重新定位、password 在 shadow 内仍被排除
3. 中国站点 smoke：zhipin/zhaopin/51job/lagou/liepin 各 ≥2 个字段样本命中（其中 Boss直聘 name+phone 必测）；中文词库单测（薪资/到岗/学历/专业各 ≥2 变体）
4. 现有 161 测试不回归；新增测试 ≥ 15；`npm test`/`npm run smoke`/`npm run build` 全绿
5. build 后 grep dist 无 CDN/远程 URL；all_frames 不改变 matches 范围（仍 http/https）
6. options「从当前页学习」在多 frame 页面能列出子 frame 字段（标注 frame 域名）

---

# 迭代 6：浏览器 E2E 基建（Playwright 真实站点 mock 验证）

## 动机
迭代 5 的教训：smoke（字段样本级）全绿 ≠ 真实页面能用。平台验证门禁已支持 `npm run e2e` 档（verification.mjs 会执行该脚本并计入 verified/failed），本轮把 E2E 基建补上。

## 需求
1. 依赖：devDependencies 加 playwright（chromium）；`npm run e2e` 跑全部 E2E 用例
2. **mock ATS 站点**（tests/e2e/fixtures/*.html，本地 file:// 或内置 http 服务）：
   - greenhouse-mock.html：标准表单（first_name/last_name/email/phone + 开放问题 textarea）
   - zhipin-mock.html：Boss直聘风格投递弹窗（name/phone/email）
   - workday-shadow-mock.html：字段放 2 层 shadowRoot 里
   - iframe-page.html：父页嵌 iframe 表单（Greenhouse 嵌入场景）
3. **用例**（加载 dist/ 扩展，chromium `--load-extension` + `--headless=new`）：
   - 每个 mock 页：注入简历（storage 预置）→ 触发填充（模拟 popup 消息或直接调 content 暴露的填充入口）→ 断言字段值 + 高亮 class 存在
   - 开放问题必须为空
   - iframe 用例：填充发生在 iframe 内
   - shadow 用例：shadow 内字段被填充
4. 扩展加载前提：manifest MV3 service_worker 可在 headless=new 工作；若 popup 消息难模拟，允许 content script 暴露 `window.__justclick_fill__`（仅测试钩子，需在 build 时由环境变量开关，默认不暴露）
5. CI 友好：CI=1 单次执行不 watch；超时上限单用例 15s

## 验收
1. `npm run e2e` 全绿（≥6 个用例：4 mock 页 + iframe + shadow）
2. GGB 验证门禁跑 `npm run e2e` 计入结论（平台已支持）
3. `npm test` 204 不回归；新增文件不破坏 build（e2e/ 不进 dist）
4. PRD 更新使用说明（如何本地跑 E2E）

## 使用说明（本地跑 E2E）

迭代 6 的 E2E 是**真浏览器 + 真扩展**，不是 jsdom 单测：Playwright 启动 `channel: 'chromium'` 的 Chrome for Testing，用 `--load-extension` 加载 `dist/`，再由 runner 起一个只监听 `127.0.0.1` 随机端口的静态服务托管 mock ATS 页。

```bash
npm install     # 首次：安装 playwright（devDependency，精确 1.63.0）
npm run e2e     # 跑全部 6 个用例
```

- **会先自动 build**：`run.mjs` 第一步执行 `node scripts/build.mjs`，失败直接退出 1。原因是 GGB 验证门禁里 e2e 先于 build，而 `dist/` 被 gitignore，不能假设它已存在。
- **只走本地 http**：mock 页由 `node:http` 提供，监听 `127.0.0.1:0`（随机端口）。不用 `file://`——`content_scripts` 只匹配 `http/https`，`file://` 页面注入不了。
- **CI 友好**：`CI=1` 时单次执行、不 watch；单用例超时 15s；结尾输出机器可读的 `E2E_SUMMARY cases=6 pass=6 fail=0`，失败时把截图与页面 HTML 落到 `tests/e2e/.artifacts/`（已 gitignore）。
- **产物不进 dist**：`tests/e2e/` 只被 runner 读取，构建只拷贝 `src/`（+ `vendor/`），`tests/e2e-config.test.js` 会实测这一点。
- **`npm run e2e:ai` 仍是真实 AI 链路**：旧脚本 `scripts/e2e-ai-test.mjs` 保留原语义（需要真实 API Key 才跑），与离线可跑的 `npm run e2e` 分开，互不替代。

首次跑如果浏览器没装，Playwright 会提示 `npx playwright install chromium`（需要网络）；本机已缓存 `chromium-1243`，无需重复下载。

---

# 迭代 7：真实站点回归 + 填充度量 + 填充前预览（0.8.0 已交付，真实回归待人工执行）

## 审计结论（为什么是这三个）
迭代 1-6 把「能不能填」修到了 E2E 绿，但作为产品还差三块才能谈「敢不敢用、好不好用」：
1. **可信度风险（P0）**：README 自述「站点规则来自公开 DOM 结构推断，**未在真实登录态逐站回归**」。mock 全绿 ≠ 真实站点可填，一旦用户第一次在真实 Boss/Workday 上翻车，流失是不可逆的。
2. **没有度量闭环（P0）**：零遥测是隐私底线（不变），但**本地**成功率统计不违反这条线。没有 filled/missing 趋势，规则优化全凭感觉，「反过拟合」无从验证。
3. **误填无后悔药（P1）**：现在是「点一下直接填」，`contains` 类规则一旦误判，用户要手工逐格擦除。填充前预览（可选模式）把事后报告变成事前确认。

## 需求 1：真实站点回归（docs/REAL-SITE-MATRIX.md）
- 选 8 个真实目标：Greenhouse / Lever 公开职位页（无需登录）、Workday 公开职位页、Boss直聘 / 智联 / 51job / 拉勾 / 猎聘（登录态，手动执行）。
- 产出矩阵表：站点 × 验证方式 × 状态；每个 ✗ 落 backlog 条目（选择器样本 + 期望 key）。
- 公开页回归依赖现网 DOM，**不进离线 E2E**（零外部资源红线）；执行方法写入矩阵文档，登录态部分沿用 `docs/MANUAL-TEST.md`。
- **交付状态**：`docs/REAL-SITE-MATRIX.md` 已建立（8 站点、执行方法、回归纪律）；E2E 用例数 6 → 8；真实回归行为 ⬜ 待人工执行（需要真实账号与现网访问）。

## 需求 2：本地填充度量（lib/stats.js，纯函数可单测）
- 每次填充后把 `{ts, host, filled, missing, notFound, shadowHits, frames}` 追加到 `jc.stats`（环形缓冲，上限 500 条，超旧丢弃）。
- options 新增「填充统计」区：总次数、按站点聚合的成功率（filled / (filled+missing)）、近 30 天趋势（纯文本/ASCII 柱状图，不引入图表库）、「导出 JSON」。
- popup 报告底部加一行「该站点历史成功率 x%（n 次）」。
- **隐私红线**：数据只存 chrome.storage.local，随「导出 JSON」明示可选导出；不联网、不含字段值本身（只计数）。
- **验收**：stats 记录/聚合/裁剪单测 ≥ 6；options 渲染模型单测；红线单测断言 stats 不含任何字段值。

## 需求 3：填充前预览（可选模式，默认关）
- options 加开关「填充前先预览」。开启后 popup 点击「一键填充」→ 先跑**干跑**（content 返回填充计划但不写值）→ popup 渲染计划表（字段 = 将填的值，逐行可取消勾选）→ 「确认填充」才执行。
- 干跑复用现有匹配管线，新增 `JC_FILL_DRYRUN` 消息类型；确认路径与现有 `JC_FILL` 完全一致（计划只做展示，不做为填充输入——防计划被篡改后绕过匹配引擎）。
- **验收**：干跑不写值的单测（对 content.js 静态断言 + stub DOM）；取消勾选项不出现在最终 filled；开关默认 false。

## 需求 4：打磨清单（小项打包）
- popup 的 shadow 命中角标从纯文本升级为 CSS 徽标（README 自述「角标样式待补」）。
- 删除残留文件 `.jc-iter5-rework`。
- `docs/MANUAL-TEST.md` 与迭代 7 矩阵合并去重。

## 不做（明确划界）
- ~~不做开放问题 AI 代写~~：**已按决策立项为迭代 8**（见下节）——采用「AI 起草 → 人检查/修改 → 确认才填入」三段式，内容由人负责，与「AI 简历导入 → 预览确认」同构。
- 不做多简历切换：PRD MVP 期 defer 项，等真实回归确认单简历流稳定后再做（候选迭代 9）。
- 不做云同步/账号体系（隐私底线）。

---

# 迭代 8：开放问题 AI 起草（BYOK，人检查后填入）（0.8.0 已交付）

## 动机
表单里的开放问题（「为什么想加入我们」/ cover letter /「还有什么想补充的」）不是简历字段，匹配引擎刻意留空。用户仍要逐题手写。迭代 4 的 BYOK 链路已通，自然延伸是：AI 起草 → **人在 popup 里检查/修改** → 点「填入」才写进页面。内容责任在人，与「AI 简历导入 → 预览表逐行确认」同一信任模型。

## 需求
1. **检出**：填充完成后 popup 自动扫一遍（复用 JC_SCAN_FIELDS），用纯函数 `detectOpenQuestions` 挑候选：全部可见 textarea + 命中中英双语语义线索的 input（为什么/动机/补充/cover letter/why/tell us…）。「期望薪资」这类字段不得误报。
2. **起草**：每个问题一个「AI 起草」按钮。复用 `jc.aiSettings`（未配置则给引导文案，不报错堆栈）；`buildAnswerPrompt(question, resumeSnapshot)` 只带简历已有字段，明示禁止编造、只输出正文、≤200 字；走 `ai-client.callChat`（`responseFormat:false`，非 JSON）。
3. **人检查**：草稿进可编辑 textarea，可改、可「重新起草」、可「放弃」。
4. **填入**：点「填入」才发 JC_FILL_ONE（selector 定位，支持 shadow 路径），只写值、不提交表单；成功后标记「已填入 ✓」。

## 边界与安全
- AI 输出**永不直接写页面**，必须经人确认这一步；E2E 里 AI 调用不进离线测试（固定文本代替），协议层验证「扫描 → 填入 → 不提交」。
- 复用既有红线：key 只在 Authorization 头；JC_FILL_ONE 不点提交（静态断言单测）。
- 不做：自动批量起草全部问题（一次一题，逐题确认）、把答案存进简历字段。

## 验收（已达成）
1. `lib/open-questions.js` 纯函数单测 ≥ 8：检出（textarea 全候选/input 需线索/期望薪资不误报/去重）、prompt 约束、parseAnswer 容错。
2. 红线静态断言：popup 只走 JC_FILL_ONE、无 .submit()/requestSubmit/.click()；起草调用 responseFormat:false。
3. E2E 用例：greenhouse mock 扫出开放问题 → JC_FILL_ONE 按 selector 填入 → `__submitted===0`。
4. 题干展示真实 label 文案（content 扫描时优先 label[for]，不退成 name 属性）。

## 验收标准（全部必须）
1. `npm test` 211 不回归；新增测试 ≥ 12；`npm run smoke` / `npm run build` / `npm run e2e` 全绿。
2. 上面三个需求的各自验收条目全过。
3. build 后 grep dist 无 CDN/远程 URL（红线复测）。

---

# 迭代 9：多段经历 + 按模块匹配 + 组件库下拉（国内网申真实可用）（目标 0.9.0）

## 审计结论（为什么是这三件）
对竞品「牛客网申助手」1.1.6 做了静态分析，再对照国内校招网申（Moka / 北森 / 飞书 / 各国企自建站）的真实表单，JustClick 有三个结构性缺口，单靠加规则补不上：
1. **简历只有单层字段**：网申的主体是「教育经历 × N 条」「实习/工作经历 × N 条」「项目经历 × N 条」，JustClick 现在只有 `school` / `major` 这类单值字段，第二条经历根本没有数据可填。
2. **字段缺少所属模块**：「开始时间」「描述」「名称」在教育、实习、项目里都会出现。现在引擎只看 label，没法区分。
3. **只支持原生 `<select>`**：国内 ATS 的下拉几乎都是 Ant Design 或 Element 组件（DOM 是 div 加挂到 body 的弹层）。学历、专业、学校、到岗时间这些高频字段现在全部失败。

借鉴的是思路（按组件库适配，而不是按站点适配；用模块和记录做上下文），**不搬竞品的选择器配置和代码**，选择器我们对照组件库官方 DOM 自己写。差异化底线不变：本地优先、不上传、不录屏。

## 需求 1：多段经历简历模型（schema v3）
1. `jc.resume` 新增 `sections`：
   - `education[]`：`school / major / degree / start / end / gpa`
   - `work[]`（含实习）：`company / title / start / end / description`
   - `project[]`：`name / role / start / end / description`
   - 每条记录带稳定 `id`，每个模块最多 10 条；日期统一存成 `YYYY-MM`，`end` 允许取 `present`（至今）。
2. **v2 → v3 迁移**（纯函数 `migrateResume`，幂等）：已有的 `school / major / degree / 毕业年份` 播种成 `education[0]`。原来的单值 key 保留为 `education[0].*` 的别名，所以已有的用户规则、`FIELD_KEY_ALIASES`、迭代 2–8 的测试都不受影响。
3. options 新增「经历」区：按模块增删记录、上移/下移，失焦即保存（复用迭代 3 的防抖保存器），完整度计入总进度。
4. 迭代 4 的 AI 导入把提示词扩展到输出数组模块；预览表按「模块 › 第 i 条」分组逐行确认，默认规则不变（AI 为空不覆盖）。
5. 导出 / 导入 JSON 包含 `sections`，`validateResume` 校验条数上限、日期格式和字段长度。

## 需求 2：按模块分组感知填充
1. 新增纯逻辑模块 `lib/sections.js`：
   - `classifySection(title)`：用中英词典判断模块。教育经历/教育背景/Education → `education`；工作经历/实习经历/Work Experience/Employment → `work`；项目经历/Projects → `project`；其他返回 `null`。
   - `groupRecords(descriptors)`：根据描述符上的 `sectionTitle`、`containerSignature`、`containerOrdinal` 算出 `[{module, index, fields}]`。
2. content 抽取描述符时补三个属性：
   - `sectionTitle`：向上最多 6 层祖先，在每层之前找最近的 `legend`、`h1`–`h6`，或者 class 含 title/header 的文本。
   - `containerSignature`：同一模块下重复出现的兄弟容器的结构指纹（子控件的 tag/type 序列）。
   - `containerOrdinal`：该容器在同类兄弟里的序号。
3. 匹配：模块组内的字段对应到记录子字段（如 `education[1].start`）。同样是「开始时间」，在教育组和实习组里取不同的值。模块组外的字段照旧走现有引擎。优先级不变：用户规则 → 站点/ATS 规则 → 字典；用户规则允许指定 `target: "education[*].school"`。
4. **槽位不够就提示，不自动加**：页面有 k 个槽位、简历有 n 条时，只填前 min(k, n) 条。n > k 时报告显示「教育经历还有 n−k 条未填：请在页面点『添加』后再点一键填充」。再填一次时第 i 个槽位对应第 i 条记录，结果幂等。
5. 报告和预览里的条目带上「教育经历 › 第 2 条 › 学校」这样的路径。

## 需求 3：组件库下拉适配（Ant Design、Element）
1. 新增纯逻辑模块 `lib/widgets.js`：适配器是**纯数据**，结构为 `{kind, rootSelector, triggerSelector, searchInputSelector, dropdownSelector, optionSelector, selectedTextSelector}`。本迭代覆盖 antd v3、antd v4/v5、Element UI 2、Element Plus。`detectWidget(desc)` 根据描述符的 class 链判断组件类型。以后增加 Moka、北森、飞书时**只加数据、不改驱动**。
2. 新增 `src/content/widget-driver.js`（组件交互只允许出现在这个文件里）：
   - 在 trigger 上派发 mousedown/click 打开下拉。
   - 用 MutationObserver 最多等 1500ms，取**打开之后新出现的、可见的**弹层（弹层可能挂到 body 下）。
   - 用 `select-match` 选出目标项（精确 → 包含 → 同义词组），在该项上派发点击。
   - 回读 `selectedTextSelector`，确认显示的值变了，才算填充成功。失败就按 Esc 关闭弹层，记一条 failure，不留下打开的弹层。
   - 可搜索的下拉（学校、专业这类大列表）：在搜索框写值并派发 input 事件，等选项刷新后再选。
3. **红线修订（本迭代的关键决策）**：组件下拉绕不开模拟点击，所以把迭代 3 的「不得模拟点击」从「全面禁止」改成「白名单内允许」：
   - `content.js` 仍然禁止 `.click()`、`.submit()`、`requestSubmit()`，现有静态断言保持不动。
   - `widget-driver.js` 只能交互通过 `isSafeInteractionTarget(el, widgetRoot, openedDropdown)` 检查的元素：必须在已识别的组件根节点里，或在它刚打开的弹层里。`button[type=submit]`、`input[type=submit|image]`、`a[href]`、`form` 及其上的提交按钮一律拒绝。这个守卫函数要有单测。
   - 新增静态断言：只有 `widget-driver.js` 包含事件派发代码，而且全文没有 `submit` 或 `requestSubmit` 调用。
4. mock fixture（零外部资源）：新增 `antd-mock.html` 和 `element-mock.html`，用手写的最小 DOM 和内联脚本模拟弹层挂到 body、搜索过滤、选中后回写文本；表单里放一个提交按钮并计数。
5. `docs/REAL-SITE-MATRIX.md` 新增「组件库下拉」行（Moka / 北森 / 飞书 / 任一 antd 网申站），状态为待回归。

## 需求 4：日期字段
1. 原生 `type=month` / `type=date` 不再跳过：对应 `start` / `end` 时分别写 `YYYY-MM` / `YYYY-MM-01`，`present` 不写，进待填。
2. 文本型日期框按 placeholder 判断格式（`YYYY-MM`、`YYYY/MM`、`YYYY.MM`、`YYYY年MM月`），纯函数 `formatDateFor(placeholder, value)` 可单测。
3. 组件日期选择器（ant-picker、el-date-editor）**本迭代不填**，在报告里标成「需手动」。

## 交付顺序（两段，每段都能独立全绿）
- **9A**：需求 1 + 需求 2 + 需求 4（数据模型和匹配，不碰交互红线）
- **9B**：需求 3（组件驱动和红线修订）

## 不做（明确划界）
- 不自动点「添加一条」或「新增经历」按钮（交互面最大、最容易误点，等 9B 的守卫跑稳后再评估）。
- 不做组件日期选择器；不做 Moka / 北森 / 飞书专用适配（只保证加数据就能扩展）。
- 不做多简历切换（从迭代 7 规划的「候选迭代 9」顺延到迭代 10）。
- 不做服务端匹配、录屏、截图上传；不直接复用竞品的选择器配置。

## 验收标准（全部必须）
1. `npm test` 235 条不回归，新增测试 ≥ 30：
   - 迁移幂等和别名兼容 ≥ 6
   - sections 分类和分组 ≥ 8
   - 日期格式化 ≥ 5
   - widgets 识别和 `isSafeInteractionTarget` ≥ 8
   - 静态红线断言 ≥ 3
2. 迁移：v2 简历加载后自动变成 v3，已有字段值、用户规则、`jc.pending` 都不丢；v3 再迁移一次结果不变。
3. E2E 新增 ≥ 4 个用例：
   - 两条教育经历加一条实习的 mock：两个「开始时间」分别填对
   - 页面只有 1 个槽位、简历有 2 条：报告提示还有 1 条未填
   - antd mock：学历、可搜索的学校都选中，回读值正确
   - element mock 同上

   所有用例都要求提交计数为 0、页面上没有残留打开的弹层。
4. `npm run smoke`、`npm run build`、`npm run e2e` 全绿；build 后 grep dist，无 CDN 或远程 URL。
5. 无新增权限：manifest 的 `permissions` 和 `host_permissions` 和 0.8.0 一致。
6. README 补「迭代 9 新增」一节；REAL-SITE-MATRIX 补组件库行；版本号改成 0.9.0。
