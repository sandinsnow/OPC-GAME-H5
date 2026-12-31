# 内容与数值规格 · docs/05

| 项 | 值 |
|---|---|
| 上游 | docs/02（公式）· docs/01 §6（配额） |
| 下游 | `src/content/*.json`（唯一落地形式）· docs/04 §7 ContentPack 校验 |
| 原则 | **所有数值只存在于数据表**，代码里只有公式与常量入口；调数值不碰逻辑，改逻辑不碰数值 |

---

## 1. 数据契约总则

| 规则 | 说明 |
|---|---|
| 格式 | JSON 文件，TypeScript 类型由 `src/content/schema.ts` 定义，构建期 `zod` 校验 |
| 命名 | `evt_`事件 · `ord_`订单 · `tl_`工具 · `sk_`技能 · `emp_`员工 · `ta_`天赋 · `ed_`结局 · `stg_`关卡 · `tx_`文案 |
| 序号 | `evt_{tag缩写}_{三位}`，如 `evt_hlt_004`；已下线的 id 不复用 |
| 单位 | 现金 = 元（整数）；精力/信誉/流量/知识/合规 = 点（可为小数，显示取整） |
| 效果表达 | 一律写 `delta`（绝对值）或 `mult`（倍率），二者不同时出现在同一字段 |
| 版本 | 每个 pack 带 `contentVersion`，存档带 `contentVersion`，不一致时走迁移或提示重开 |
| 中文字数 | 事件描述 ≤ 120 字；选项文本 ≤ 18 字；反馈 ≤ 60 字（超出即 UI 溢出风险） |

**自动化内容校验（进 CI，见 docs/04 §7 与 §12）**
1. 每个事件 choices 数量 ∈ [2,3]；
2. 每个 choice 的 effects 至少 1 个正、1 个负（禁止「无代价正确选项」，对应 E1）；
3. 禁止出现全 0 effects；
4. `stageRange` 必须落在已定义关卡内；
5. 同一 tag 的 `cooldown` 事件在关卡内不重复；
6. 结局判定条件按序求值且最后一条为 `else` 兜底（保证完备）；
7. 每个 `tx_` key 被引用 ≥ 1 次（防死文案）；
8. 现实注解统一使用玩家术语，禁止未解释的 `OPC` 缩写（构建期阻断，要求改写为「一人公司」）。

---

## 2. 事件（Event）

### 2.1 Schema

```jsonc
{
  "id": "evt_hlt_004",
  "title": "连续第五天凌晨两点",
  "tag": "健康透支",
  "stageRange": [1, 6],
  "condition": { "energyBelow": 30, "consecutiveLateNights": 4 },
  "weight": 30,
  "cooldownDays": 10,
  "onceOnly": false,
  "description": "你已经连续四天在凌晨两点合上电脑。今天眼睛发涩，心跳有点快。项目还有两天交付，客户在等。",
  "choices": [
    {
      "text": "再肝一晚，把交付发出去",
      "effects": { "cash": 0, "energy": -25, "reputation": 4, "knowledge": 0 },
      "risk": { "chance": 0.35, "altEffects": { "energy": -45, "cash": -600 }, "altFeedback": "你在出租车上吐了，去医院挂了一晚水，项目第二天才发出去。" },
      "feedback": "凌晨四点你发完了最后一版。客户回了个「收到」。"
    },
    {
      "text": "跟客户说明，延后两天",
      "effects": { "energy": 10, "reputation": -5, "cash": 0 },
      "feedback": "客户同意了，但说「下次这样就不是你了」。"
    },
    {
      "text": "把这一单转给同行，分三成",
      "effects": { "energy": 15, "cash": -900, "reputation": 1, "knowledge": 1 },
      "feedback": "你损失了钱，学到了一句：能外包的都不该是瓶颈。"
    }
  ],
  "annotation": "钱不够会停摆，四次卧床也会让公司停摆。健康不是成本项，是生产能力。"
}
```

### 2.2 主题配额

| tag | MVP 数量 | 完整版 | 主要关卡 | 服务的机制 |
|---|---|---|---|---|
| 客户与现金流 | 12 | 45 | 1,2,3 | 报价、账期、逾期、退款 |
| 完美主义 | 7 | 25 | 1,2,4 | 无效动作、返工 |
| 追风口 | 7 | 25 | 1,2,4 | 赛道切换成本 |
| 健康透支 | 6 | 20 | 1..6 | 精力、疲劳、卧床 |
| 工具与AI依赖 | 7 | 30 | 2,3,4 | 订阅费、员工出错、幻觉返工 |
| 合规与风险 | 6 | 25 | 2,3,5 | 合规阈值、监管、连带责任 |
| 竞争与平台 | 5 | 30 | 3,4,5 | 流量衰减、平台规则突变 |
| **合计** | **50** | **200+** | | |

### 2.3 MVP 事件清单（50/50 已完成）

> 权威清单在 `src/content/events.ts`（每条含 title / tag / 关卡范围 / 触发条件 / 三个选项与效果 / 现实注解），
> 由 `pnpm content:check` 与 `tests/content.test.ts` 逐项校验主题配额与两关覆盖度。下表保留为**编写模板**，
> 展示一条事件需要填哪些字段与什么样的 trade-off，供后续补到 200+ 条时照此风格写。

**客户与现金流（12）**

| id | 标题 | 关卡 | 触发条件 | 核心 trade-off |
|---|---|---|---|---|
| evt_cashflow_001 | 前同事介绍的第一单（脚本必触发） | 1 | Day 1~3 | 接（占满时段）/ 加价（信誉风险）/ 拒（无收入） |
| evt_cashflow_002 | 客户说「先做后付」 | 1-2 | 有在谈订单 | 现金提前 vs 坏账风险 |
| evt_cashflow_003 | 甲方要求砍一半 | 2 | 大单进行中 | 降价保客户 / 谈崩 / 换范围 |
| evt_cashflow_004 | 尾款拖了 40 天 | 2-3 | 完成交付 ≥2 | 催款耗精力 / 认赔 |
| evt_cashflow_005 | 客户要发票 | 2 | 累计收款 ≥5000 | 合规 −10 或 花钱找代账 |
| evt_cashflow_006 | 突然来了三张单子 | 2 | 流量 ≥50 | 全接（透支）/ 挑一单（错失） |
| evt_cashflow_007 | 老客户介绍新客户 | 2 | 信誉 ≥65 | 免费帮忙 / 正常报价 |
| evt_cashflow_008 | 客户要求改第 11 版 | 1-2 | 返工 ≥2 | 免费改（信誉+）/ 加收（信誉−） |
| evt_cashflow_009 | 对手报价只有你一半 | 2 | 信誉 ≥50 | 降价 / 讲价值 / 放弃客户 |
| evt_cashflow_010 | 一笔到账 5 万 | 2 | 累计收款 ≥10000 | 合规/税务阈值触发点 |
| evt_cashflow_011 | 客户倒闭了 | 2-3 | 有未收尾款 | 认赔 / 花时间追 |
| evt_cashflow_012 | 有人要你垫资 | 2 | 现金 ≥8000 | 高毛利但押现金 |

**完美主义（7）**

| id | 标题 | 关卡 | 核心 trade-off |
|---|---|---|---|
| evt_perfect_001 | 你把 logo 换了 9 版 | 1 | 继续磨（流量+知识−现金−）/ 用第一版 |
| evt_perfect_002 | 网站还没上线就重写一遍 | 1 | 重写（质量+，延误工期）/ 先上线 |
| evt_perfect_003 | 「还不够好」——你不敢发出去 | 1-2 | 发布（信誉±）/ 再等三天（现金−） |
| evt_perfect_004 | 你给内部工具写了完整文档 | 2 | 知识+ / 时段浪费 |
| evt_perfect_005 | 客户其实只看首页 | 2 | 认清质量标准：省事 vs 专业 |
| evt_perfect_006 | 你拒绝了「够用就行」的建议 | 1-2 | 学一次教训 / 守住标准 |
| evt_perfect_007 | 详情页文案改了两周 | 2 | 转化率微增 vs 现金流断裂 |

**追风口（7）**

| id | 标题 | 关卡 | 核心 trade-off |
|---|---|---|---|
| evt_hype_001 | 身边人都在做 AI 应用 | 1 | 转方向（知识−，流量+）/ 稳住 |
| evt_hype_002 | 一个「必火」的赛道 | 1-2 | 追（高方差）/ 不追 |
| evt_hype_003 | 你报名了 3999 的训练营 | 1 | 知识+ 现金− 精力− |
| evt_hype_004 | 同行做出了爆款 | 2 | 抄（流量+，信誉−）/ 差异化 |
| evt_hype_005 | 你要不要做短视频 | 2 | 流量+ 精力−−（不适合你的职业） |
| evt_hype_006 | 第 4 次换方向 | 2 | 「追风口」判定入口，累计切换惩罚 |
| evt_hype_007 | 有人卖你「内部资源」 | 1-2 | 现金− / 骗局风险 |

**健康透支（6）**：见 §2.1 示例。清单：`evt_hlt_001` 失眠的第四天 · `evt_hlt_002` 体检报告异常 · `evt_hlt_003` 家人提醒你别干了 · `evt_hlt_004` 连续第五天凌晨两点 · `evt_hlt_005` 颈椎发作 · `evt_hlt_006` 你删除了运动 App。

**工具与 AI 依赖（7）**：`evt_tool_001` 订阅账单比收入先到 · `evt_tool_002` AI 员工交了一份全是幻觉的方案 · `evt_tool_003` 免费额度用完了 · `evt_tool_004` 工具涨价三倍 · `evt_tool_005` 你把客户资料贴进了在线模型（合规 −15） · `evt_tool_006` 你比工具更新还快吗（学习成本） · `evt_tool_007` 同行用 AI 一天做完你一周的活。

**合规与风险（6）**：`evt_comp_001` 个体户还是个人收款 · `evt_comp_002` 客户合同要用你的章 · `evt_comp_003` 平台抽税通知 · `evt_comp_004` 有人举报你的源码（完整版可用） · `evt_comp_005` 代账公司报价 300/月 · `evt_comp_006` 你用了未授权字体。

**竞争与平台（5）**：`evt_plat_001` 限流了 · `evt_plat_002` 账号被封 7 天 · `evt_plat_003` 平台改分成 · `evt_plat_004` 大厂上线了同款 · `evt_plat_005` 你把客户搬到了私域。

---

## 3. 订单模板（3）

| id | 名称 | 模板价 | WP | 期望质量 | 工期 | 解锁 | 预付 |
|---|---|---|---|---|---|---|---|
| ord_small_001 | 小活 | 800~1600 | 40 | 40 | 3 日 | 默认 | 不支持 |
| ord_mid_001 | 正经项目 | 3000~6000 | 120 | 52 | 8 日 | 信誉 ≥50 | 30% |
| ord_big_001 | 大单 | 8000~15000 | 300 | 64 | 18 日 | 信誉 ≥65 | 30%（谈判技能影响成功率） |

**工期起算**：`deadlineDay = 接单当日 + 工期`（不是报价出现日）。报价在列表中挂 2 日（`market.offerTtlDays`）后自动消失，**不扣信誉**——惩罚只给「接了却做不完」。

价格档位取值 = 均匀分布 + 报价系数（docs/02 §3.2）。完整版补 9 种带行业特征（设计包月、SaaS 订阅、课程分销等）。

---

## 4. 职业与天赋（4 × 3）

### 4.1 职业初始资源

| id | 职业 | cash | energy | rep | traffic | knowledge | compliance | 特殊规则 |
|---|---|---|---|---|---|---|---|---|
| cls_tech | 技术 | 5000 | 100 | 45 | 0 | 5 | 55 | 交付进度 ×1.10；内容流量 ×0.9 |
| cls_design | 设计 | 5000 | 100 | 55 | 5 | 3 | 60 | 质量 Q +4；报价 ×1.08；搭建员工 EP +3 |
| cls_content | 内容 | 5000 | 95 | 50 | 25 | 8 | 60 | 内容流量 ×1.35；AI 员工质量 +3；报价 ×0.92；客户期望质量 −4 |
| cls_biz | 业务 | 5000 | 100 | 60 | 15 | 0 | 50 | 报价 ×1.15；订单机会 ×1.25；学习 EP +4；大单信誉门槛 −10 |

### 4.2 天赋（每职业 3 选 1，量化文本）

| id | 职业 | 天赋 | 效果 |
|---|---|---|---|
| ta_tech_1 | 技术 | 全栈自助 | 交付进度 +10%，但流量自然衰减 0.94→0.97（不做推广就没人知道） |
| ta_tech_2 | 技术 | 效率偏执 | 同时订阅工具上限 +2，工具总加成 +20%，月费 +25% |
| ta_tech_3 | 技术 | 交付如狗 | 期望质量判定 −8（客户更宽容），但报价上限系数 −0.1 |
| ta_design_1 | 设计 | 一眼好看 | 内容流量 +25%，爆款概率 ×1.5 |
| ta_design_2 | 设计 | 细节控 | 质量 Q +8，但每次交付进度 −10% |
| ta_design_3 | 设计 | 提案选手 | 谈判成功率 +20%，大单解锁信誉 −5 |
| ta_content_1 | 内容 | 更新机器 | 内容行动 EP 成本 14→10 |
| ta_content_2 | 内容 | 私域存量 | 初始流量 +20，流量衰减减半 |
| ta_content_3 | 内容 | 只红不卖 | 流量 → 订单转化 +40%，但订单期望质量 −6（交付粗糙） |
| ta_biz_1 | 业务 | 脸皮厚 | 人脉行动信誉 +5（原 +3），被拒绝事件不触发 |
| ta_biz_2 | 业务 | 现金流嗅觉 | 破产线 −3000→−5000，生活费 150→120 |
| ta_biz_3 | 业务 | 资源贩子 | 可把订单转包（docs/02 §5 示例中的选项成为常规行动），抽成 15% |

---

## 5. 工具（8）与技能（4）

### 5.1 工具表

| id | 名称（现实对应） | 月费 | 效果字段 | 数值 | 副作用 |
|---|---|---|---|---|---|
| tl_ai_code | AI 编码助手（Cursor 类） | 150 | 交付进度 | +15% | — |
| tl_llm_api | 大模型 API 额度 | 60 | 员工质量 | +8 | 用量超额时现金 −50/日 |
| tl_design | 设计协作（Figma 类） | 80 | 质量 Q | +6 | — |
| tl_content | 内容排版/发布工具 | 20 | 内容流量 | +20% | — |
| tl_sched | 日程与自动化 | 0（免费档） | 时段 | 每日额外 +0.2 精力恢复 | 搭建 EP +6（学习曲线） |
| tl_finance | 记账/发票 | 30 | 合规 | +5/月，监管事件权重 −30% | — |
| tl_crm | 客户管理 | 100 | 报价系数 | +0.08 | 现金 <2000 时触发「工具癖」判定 |
| tl_server | 云服务器与域名 | 45 | 被动收入 | +15/日（个人作品集/小工具） | 宕机事件候选 |

**完整版扩展方向**：30+ 件按「生产/传播/交付/财务/合规」五栏排列，价格档 0/20/60/150/400。禁止绝对值加成，全部为系数或阈值。

### 5.2 技能表

| id | 技能 | 影响 | 每级效果 | 学习成本（现金） | MVP |
|---|---|---|---|---|---|
| sk_prompt | AI 提示工程 | 员工质量 | +5（上限仍受知识约束） | 0~300 | ✅ |
| sk_code | AI 编码 | 交付进度 | +10% | 300 | ✅ |
| sk_content | 内容创作 | 内容流量 | +15% | 0 | ✅ |
| sk_sales | 销售谈判 | 报价 & 预付成功率 | +0.05 / +10% | 600 | ✅ |
| sk_finance / sk_legal / sk_product / sk_data / sk_brand / sk_outsource / sk_pm / sk_ops | 财务 / 法务 / 产品 / 数据 / 品牌 / 外包管理 / 项目管理 / 运营 | — | — | — | P2（完整版 12 项） |

技能等级 0~4，每级 100 经验；单关最多学 2 项（docs/02 §6.1）。

---

## 6. AI 员工部门（MVP 3）

| id | 部门 | 搭建现金 | 搭建 EP | 日维护 | 被动产出 | 质量公式 |
|---|---|---|---|---|---|---|
| emp_rd | 研发部 | 1500 | 22 | 50 | 交付进度 +8~18/日 | `clamp(0, 40+知识×0.6, 30+5×sk_prompt+rand(−5,10))` |
| emp_cr | 创作部 | 1200 | 20 | 40 | 流量 +3~9/日，知识 +0.3~1.0/日 | 同上，用 sk_content 替代 sk_prompt |
| emp_ops | 运营部 | 1000 | 18 | 35 | 固定支出 −5%，信誉自然衰减 −50% | 同上，用 sk_ops（P2 技能，MVP 用知识值） |
| emp_cs | 客服部 | — | — | — | 逾期/投诉事件概率 −30% | P2 |
| emp_disp | 调度部 | — | — | — | 时段 +0.2（每天多一小块精力） | P2 |

出错率 `p = max(0, (60 − 质量) / 100)`，命中则当日该部门产出清零并 −2 信誉，走 `evt_tool_002` 文案线。

---

## 7. 结局（3 + 完整版）

| id | 结局 | 判定（优先级自上而下） | 文案基调 |
|---|---|---|---|
| ed_super | 超级个体 | 收款 ≥80000 ∧ 现金 ≥60000 ∧ 信誉 ≥90 ∧ 知识 ≥70 ∧ 精力 ≥55 ∧ 无疲劳 | 「你证明了一个人能值一家公司。」 |
| ed_boutique | 小而美老板 | 现金 ≥20000 ∧ 信誉 ≥70 ∧ 合规 ≥60 ∧ 交付 ≥5 | 「不做大，但活得很稳。」 |
| ed_job | 回到职场 | else（兜底，保证完备） | 「不是失败，是花了一次学费买认知。」 |
| ed_scale | 规模化扩张 | P2：现金 ≥60000 ∧ 员工 5 部门 ∧ 合规 ≥80 | |
| ed_exit | 被并购 | P2：知识 ≥80 ∧ 被动收入 ≥300/日 ∧ 信誉 ≥75 | |
| ed_bankrupt | 破产清算 | P2：cash ≤ −3000（MVP 为失败画面 F1） | |
| ed_liability | 连带责任 | P2：合规 = 0 且 累计收款 ≥50000（MVP 不启用） | |

阈值定标法：先跑 `DIAG=1 pnpm sim` 看稳健打法的**终值中位数与各条件单独达标率**，再把阈值放在分布的期望分位上；不要凭感觉填。v0.1 的阈值凭感觉填，实测出现「认真玩的人 100% 拿兜底结局」（因为唯一卡点其实是信誉与合规）。

---

## 8. 关卡目标表（机器可读形式）

```jsonc
{ "id": "stg_1", "name": "认知构建期", "days": 30,
  "goals": [
    {"id":"M1.1","kind":"main","metric":"cash","op":">=","target":2000,"desc":"留出跑道"},
    {"id":"M1.2","kind":"main","metric":"knowledge","op":">=","target":25,"desc":"想清楚做什么"},
    {"id":"M1.3","kind":"main","metric":"deliveriesPaid","op":">=","target":1,"desc":"第一个付钱的人"},
    {"id":"S1.1","kind":"side","metric":"reputation","op":">=","target":60,"desc":"靠得住的名声"}
  ],
  "onTimeout": { "mainDone": { "3":"next", "2":"choice_event", "1|0":"ending_eval" } } }
```

`choice_event` = docs/02 §4.1 的「延期 / 硬闯」二选一。第 2 关同结构，`days: 45`，`onTimeout: { ">=3":"ending_eval", "<=2":"ed_job" }`。

---

## 9. 文案（tx_）组织

单文件 `src/content/texts.ts`，按场景分命名空间：`tx.guide.*`、`tx.hud.*`、`tx.day.*`、`tx.stage.*`、`tx.settle.*`、`tx.ending.*`、`tx.err.*`。

**错误类文案规范**（与既有协作偏好一致：只说「为什么 + 下一步」，命令细节归文档）：

| key | 文案 |
|---|---|
| tx.err.ai.noConnection | 连不上本地模型。请确认它已启动，再点一次「测试连接」。 |
| tx.err.ai.badJson | 模型返回的格式不对，这一条改用了内置事件。 |
| tx.err.ai.timeout | 模型想得太久（超过 30 秒），先用内置事件继续。 |
| tx.err.save.quota | 浏览器存不下了，进度暂时只在内存里。清理浏览器数据后可再存。 |
| tx.err.asset.load | 这张图没加载出来，不影响游戏。 |

字符串规则：所有面向用户的文本必须来自 `tx_` 或数据表；逻辑代码里出现中文字面量即为 CI 失败（NFR-I18N-1）。

---

## 10. 全局常量（config 入口）

唯一真相是代码里的 **`src/core/balance.ts`**；下面的结构只说明「有哪些类目」，具体数值随平衡回归变动，不要在本文档里另抄一份数字表（v0.1 那样做过，结果就是 docs/12 §3.2 里那批对不上的值）。改任何数值后必须跑 `pnpm sim`（门禁 G-BAL）。

```ts
export const BALANCE = {
  schemaVersion, contentVersion, maxStage, slotsPerDay,
  energy:   { max, baseRecover, restInstant, restDayRecover, lowThreshold, lowOutputMult,
              fatigueAfterNegativeDays, fatigueMaxCap, fatigueRecoverMult, fatigueQualityPenalty,
              fatigueExitStreak, nightCostMult, nightNextDayPenalty,
              bedriddenDays, bedriddenRecoverBonus, bedCountForCollapse },
  money:    { startCash, livingCostPerDay, bankruptAt, clamp },
  market:   { trafficDecay, orderChanceDiv, maxOrdersPerDay, trafficPerOrder, offeredOrdersMax,
              prepayRate, offerChance, offerTtlDays, overdueRepPenalty,
              repGainMin, repGainMax, repTierBonus, repMarginDiv,   // 信誉按订单档位为主、质量余量为辅
              wordOfMouthTraffic, repBase, repCoef,
              reworkRepPenalty, grudgingPayRate, grudgingRepMin, grudgingRepNoise },
  quality:  { base, perSkillLevel, energyDivisor, noise, toolMaxAdd, staffMaxAdd, reworkQGate },
  delivery: { progressPerAction },
  actions:  { deliver, content, learn, network, buildStaff, rest, explore, private, admin,
              knowledgeDecayPerDay, deliveryKnowledgeBonus },
  event:    { baseChance, extraPerImbalance, maxImbalanceFactor, guaranteedAfterQuietDays,
              defaultCooldownDays, maxPerDay, recentChoiceMemory },
  tagBias:  { /* 失衡 → 主题加权 */ },
  staff:    { qualityKnowledgeDiv, qualityBase, qualityPerSkill, qualityNoise,
              errorQualityThreshold, errorReputationHit,
              passiveDeliveryRange, passiveTrafficRange, passiveKnowledgeRange,
              upkeepCostCut, runningDaysForGoal },
  skill:    { expPerLevel, maxLevel, learnPerStage },
  goal:     { s1, s2 },
  ending:   { super, boutique },
  stage2:   { delayDays, delayCash, delayEnergy, shakyMult, shakyDays, restDays, restRecover },
  sim:      { runs, qualitySlack },
  insight:  { /* 无效动作识别阈值 */ },
  content:  { minEvents, minEventsBatch, minPerTag },
} as const
```

> 表里任何数值改动，必须同步跑 §docs/02 §9 的蒙特卡洛回归；未跑回归的数值 PR 不予合入。
