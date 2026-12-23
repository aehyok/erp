# 华东示范仓 · 3D 仓储看板 v0.1

在同一个画面中查看哪辆车正在到货、哪台叉车负责卸货，以及每托货物入库后库存如何变化。首版是可本地运行的桌面浏览器演示：作业由模拟器驱动，业务事件经后端校验后写入 SQLite。名称均为虚构。

## 环境要求

- Node.js 22 或更高版本
- pnpm
- 桌面版 Chrome（首版只保证 Chrome）
- 首次安装依赖需要联网；构建完成后可离线运行

## 安装

```bash
pnpm install
```

## 启动

开发模式（前端和接口都在 Vite 上）：

```bash
pnpm dev
```

默认地址 <http://localhost:5173/>。

生产模式（先构建，再启动 Node 服务，同时提供页面和接口）：

```bash
pnpm build
pnpm start        # 等价于 pnpm preview
```

默认地址 <http://localhost:4173/>。

### 构建产物必须通过本地 HTTP 服务器打开

`pnpm build` 的产物在 `dist/` 目录。`dist/index.html` 用 `<script type="module">` 加载脚本，浏览器在 `file://` 协议下禁止加载模块脚本，所以直接双击 `index.html` 会是空白页。必须用本地 HTTP 静态服务器打开：

```bash
pnpm start
```

也可以用任意静态服务器托管 `dist/` 目录（构建使用相对路径，可以放在任意子目录下）；这样没有 `/api` 接口，页面顶栏会显示「仅本地模拟」，数据不写入数据库。

## 后端与数据库

模拟仍在浏览器里运行。页面把每个业务事件按顺序报给后端，后端用同一份业务规则（`src/domain/inbound.ts`）在自己库里的状态上推演，校验通过才写入 SQLite 并返回结果。后端不直接采用前端传来的状态。

- 开发模式：`pnpm dev` 时接口挂在 Vite 上（`/api`）。
- 生产模式：`pnpm start` 由一个 Node 服务同时提供 `/api` 和 `dist/` 静态页面。
- 数据库文件：`data/warehouse.db`，首次启动时自动建表并写入初始数据（已加入 `.gitignore`）。用环境变量 `DB_PATH` 可以改路径。
- 服务的端口和地址：`PORT`（默认 4173）、`HOST`（默认 127.0.0.1）。
- 数据库用 Node 自带的 `node:sqlite`，没有原生依赖；Node 22 下启动时会打印一条"实验特性"提示。

### 数据表

| 表 | 内容 |
| --- | --- |
| `warehouses`、`docks`、`trucks`、`forklifts`、`pallets`、`inbound_orders`、`order_received_pallets` | 当前业务状态 |
| `runs` | 每次演示运行：起止时间、状态（运行中 / 已完成 / 已重置）、模拟时间、起止库存 |
| `events` | 事件日志：序号、事件、类型、模拟时刻、是否生效、未生效原因、托盘和收货位 |
| `inventory_ledger` | 库存流水：每托落位前后的库存 |

### 接口

| 方法与路径 | 作用 |
| --- | --- |
| `GET /api/health` | 健康检查和记录数 |
| `GET /api/state` | 当前业务状态和指标 |
| `GET /api/runs`、`POST /api/runs` | 运行列表；开始一次运行（状态回到初始） |
| `GET /api/runs/:id` | 一次运行的详情 |
| `GET /api/runs/:id/events`、`POST /api/runs/:id/events` | 事件日志；上报事件（一次最多 100 个） |
| `POST /api/runs/:id/reset` | 重置：运行标记为已重置，状态回到初始 |
| `GET /api/runs/:id/ledger`、`GET /api/ledger` | 库存流水 |

### 查看数据库

```bash
pnpm db:summary            # 读取 data/warehouse.db
pnpm db:summary <路径>     # 指定数据库文件
```

### 同步的开关与失败行为

- 默认开启。地址加 `?sync=0` 关闭（浏览器回归测试默认关闭）。
- 后端不可用时演示照常运行，顶栏显示「仅本地模拟」，事件不落库。
- 上报失败时顶栏显示「同步失败」；这次运行在后端停留在不完整状态，下一次开始演示时自动标记为已重置。
- 页面刷新或中途关闭时，后端未结束的运行同样会在下一次开始演示时标记为已重置。

后端是本地演示用的：没有登录和权限，只服务这一个仓库，数据只来自模拟器，不连接真实 ERP。

## 构建

```bash
pnpm build
```

先执行类型检查（`tsc --noEmit`），再执行 `vite build`。Vite 只转译 TypeScript，不做类型检查。也可以单独运行 `pnpm typecheck`。

## 测试

```bash
pnpm test            # Vitest 单元测试
pnpm test:e2e        # Playwright：全部项目（浏览器回归 + 接口端到端 + 生产冒烟）
pnpm test:e2e:prod   # Playwright：只跑生产构建冒烟
```

首次运行 Playwright 前需要安装浏览器：`pnpm exec playwright install chromium`。

发布验收清单的逐项结果、待人工和待目标电脑完成的事项见 `ACCEPTANCE.md`。

| 层 | 命令 | 内容 |
| --- | --- | --- |
| 单元测试 | `pnpm test` | `tests/unit/`：业务规则与不变量、模拟时钟与事件、路线采样、场景对象图，以及仓储层和 REST 接口（`server.test.ts`，使用内存数据库和真实 HTTP 请求）。不依赖浏览器 |
| 浏览器回归 | `pnpm exec playwright test --project=regression` | `e2e/*.spec.ts`（除 `prod-smoke.spec.ts` 和 `api.spec.ts`）：用测试接口控制模拟时间，用 Playwright Clock 控制浏览器时间。共 30 项，其中 `e2e/ux.spec.ts` 覆盖悬停、快捷键、加载与异常提示；同步默认关闭 |
| 接口端到端 | `pnpm exec playwright test --project=api` | `e2e/api.spec.ts`（8 项）：开启同步后事件写入数据库、中途重置、后端不可用、关闭同步时不发请求，以及历史运行记录 4 项 |
| 生产构建冒烟 | `pnpm test:e2e:prod` | `e2e/prod-smoke.spec.ts`：生产构建没有测试接口，按真实时间跑完演示，核对终态、数据库里的状态与页面一致、无外部请求、无 console error |

Playwright 会自行启动所需的服务：5173（开发，端口已占用时复用现有服务）、5175（接口测试用，数据库 `data/e2e-test.db`）、4173（先构建再启动生产服务，数据库 `data/e2e-smoke.db`）。两个测试数据库都不会写入 `data/warehouse.db`。运行前需要先停掉占用 4173 端口的旧服务。

## URL 参数

| 参数 | 作用 |
| --- | --- |
| `?measure=1` | 测量模式：点击「开始演示」后记录每个渲染帧的真实时间戳，演示结束时把结果写入 `window.__WMS_MEASURE__`，并在左侧面板显示平均帧率、P95 帧耗时、最长单帧、实际像素比和阴影配置，可导出 JSON |
| `?quality=0..3` | 固定画质，不做自动降级：0 为像素比上限 1.5、阴影贴图 2048；1 为像素比上限 1.0；2 再把阴影贴图降到 1024；3 关闭阴影。超出 0–3 的取值会收拢到 0–3 |
| `?sync=0` | 关闭数据同步：事件不报给后端，不写入数据库 |

不带 `quality` 时按帧率自动降级：先把像素比降到 1.0，再把阴影贴图降到 1024，最后关闭阴影。两个参数可以同时使用，例如 `/?measure=1&quality=0`。

## 键盘快捷键

| 按键 | 作用 |
| --- | --- |
| 空格 | 主按钮动作：开始演示 / 暂停 / 继续 / 重新演示 |
| R | 重置 |
| Home 或 H | 回到全景 |
| Esc | 等同点击空白：恢复仓库详情，取消过渡并退出跟随，镜头留在原处 |

带 Ctrl、Alt 或 Meta 时不响应。空格只触发主按钮动作一次，不会同时触发当前聚焦按钮的点击。

## 交互反馈与异常提示

- 鼠标悬停在场景中的对象上时，光标变为手型，并显示一圈比选中框更淡的描边；已选中的对象不叠加悬停描边。悬停不改变选中对象和镜头。
- 场景初始化期间显示「正在加载场景…」，首帧渲染完成后消失。
- 浏览器无法创建 WebGL 画面时显示明确提示，而不是空白页。
- WebGL 上下文丢失时显示提示，点「重新加载场景」后恢复。

## 历史运行记录

顶栏的「历史记录」按钮打开一个对话框，读取 SQLite 数据库里的内容：

- 左侧列出每次演示运行（最新在前，最多 50 条）：起止时间、状态（运行中 / 已完成 / 已重置）、模拟时间、库存和事件数。
- 右侧显示选中运行的库存流水（每托落位前后的库存）和事件日志（序号、模拟时刻、事件、是否生效、未生效原因）。
- 对话框打开期间全局快捷键不生效；按 Esc、点「关闭」或点遮罩关闭，焦点回到按钮。
- 需要后端。后端不可用时显示提示和「重试」按钮。
- 列表在打开对话框时读取一次；要看最新数据点「刷新」。

## 帧率测量

`scripts/measure.mjs` 按开发计划第 3.5 节「固定交互脚本」对生产构建做真实时间测量（视口 1920×1080、`deviceScaleFactor` 1）。脚本只输出数据，不做通过/不通过判断。

```bash
pnpm build
pnpm preview                      # 另开一个终端，保持运行
node scripts/measure.mjs [输出 JSON 路径] [预览地址，默认 http://127.0.0.1:4173]
```

- 输出 JSON 包含页面内的原始测量结果（起始时间、每个渲染帧的时间戳、平均 FPS、P95 帧耗时、最长单帧、实际像素比、阴影配置）、每一步的实际执行时刻、浏览器版本和视口。
- 省略输出路径时写入当前目录的 `measure-result.json`。
- 退出码：0 正常；1 运行失败（原因写入输出 JSON 的 `error`）；2 演示跑完但画布空白点击没有通过复核（本次数据未按固定脚本执行）。
- 脚本默认以无界面浏览器运行，使用软件渲染，数字只适合验证脚本机制。目标电脑上验收时改用有界面浏览器：
  - PowerShell：`$env:MEASURE_HEADED='1'; node scripts/measure.mjs`
  - bash：`MEASURE_HEADED=1 node scripts/measure.mjs`

## 目录结构

```
src/
  domain/        实体类型、入库规则、库存计算、不变量检查
  simulation/    初始数据、模拟时钟、事件表、路线定义与采样
  scene/         模型、挂点、灯光、镜头模式、拾取与动画
  stores/        业务状态、选择、镜头模式与演示控制
  components/    指标、详情、列表、时间轴等面板
  api/           接口契约（前后端共用）、接口客户端、事件同步
  testApi.ts     浏览器测试接口（仅开发和测试构建安装）
server/           后端：SQLite 建表与仓储层、REST 接口、生产服务、开发中间件、数据库查看工具
tests/           Vitest 单元测试（tests/unit/）
e2e/             Playwright 浏览器回归与生产构建冒烟
scripts/         帧率测量等辅助脚本
data/            运行时生成的 SQLite 数据库（不纳入版本控制）
dist/            pnpm build 的产物
```

## 依赖许可

| 依赖 | 许可 | 是否随构建产物分发 |
| --- | --- | --- |
| React、React DOM | MIT | 是 |
| Three.js | MIT | 是 |
| Zustand | MIT | 是 |
| GSAP | GreenSock 标准免费许可（不是 MIT）：<https://gsap.com/standard-license> | 是 |
| Tailwind CSS | MIT | 构建时使用，产物含其生成的样式 |
| Vite | MIT | 仅构建 |
| tsx | MIT | 仅运行后端服务 |
| TypeScript | Apache-2.0 | 仅构建（类型检查） |
| Vitest | MIT | 仅测试 |
| Playwright（`@playwright/test`） | Apache-2.0 | 仅测试 |

许可全文在 `node_modules/<包名>/LICENSE`（GSAP 的许可说明见其包内 README 和上面的链接）。对外分发时按实际分发内容保留这些声明。

## 已知限制与待办

以下事项需要人工或目标电脑完成，仓库内的自动化测试不覆盖：

- **帧率验收（目标电脑）**：在目标电脑上用生产构建按固定交互脚本测量（`node scripts/measure.mjs`），核对实际像素比、阴影配置和原始时间戳。验收门槛：平均帧率不低于 45 FPS、P95 帧耗时不超过 33 毫秒、最长单帧不超过 200 毫秒、无未捕获异常。
- **真实切换标签页（人工复核）**：运行中切到其他标签页 30 秒再切回，核对车辆不瞬移、事件不乱序、库存不重复增加；暂停后切走再切回仍为暂停。自动测试只模拟页面隐藏和恢复。
- **首屏评审（人工）**：在目标电脑按首屏评审标准检查全景下仓库、月台、卡车、叉车是否一眼可辨认。

本版的范围：

- 只保证桌面版 Chrome；不含全局搜索、多仓切换、登录、消息、移动端、其他浏览器和多车避碰。
- 数据全部来自模拟器，名称均为虚构。初始库存 120 托是账面数，场景只逐托展示本次作业的 2 托；首版约定收货位落位即确认入库。
- 后端只接收模拟器上报的事件，没有登录、权限和审计，不连接真实 ERP。
- 生产构建不含测试接口：`window.__WMS_TEST__` 只在开发和测试构建中安装。
