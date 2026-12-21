# Game UI QA · 游戏界面视觉验收工具

[English](README.md) · [下载离线工具](https://github.com/oddknack/game-ui-qa/releases/latest/download/game-ui-qa.html) · [Agent 操作手册](AGENTS.md) · [命令与配置](docs/reference.md)

[v0.7.0](docs/releases/v0.7.0.md) · 动态页面可用 CLI [定帧采样](#动态页面定帧)。[Game UI Compiler v0.3.0](https://github.com/oddknack/game-ui-compiler/releases/tag/v0.3.0) 可以调用批量验收，通过项目适配器挂载图层并复测失败项。

输入设计稿和实际运行截图，自动找出差异最大的区域，输出热图、坐标和修复单。适用于游戏 HUD、网页、原生应用截图和其他静态渲染结果。

例如，按钮自身可能是正圆，但控制台底图被拉伸，按钮外圈就会变成椭圆。下面的示例将两层分开检测。外圈约为 232 × 324 像素，内键为 164 × 164 像素。

![离线工具分别检测变形外圈和圆形内键](docs/preview.png)

当前源码使用 Bun。已发布的历史压缩包请按对应版本内的说明运行。

## 无需安装，直接看图

1. 下载 [game-ui-qa.html](https://github.com/oddknack/game-ui-qa/releases/latest/download/game-ui-qa.html)，用现代桌面浏览器打开。单文件离线运行，图片在本机处理。
2. 点击 **Compare two images**，选择设计稿与实装图。核对文件顺序，必要时交换。
3. 使用 **Pixel difference** 查看热图，或用 **Overlay** 调节叠图透明度。区域越亮，像素差异越大。
4. **Report** 导出 JSON，**Handoff** 导出可交给开发人员或 AI 的 Markdown 标注。
5. 如果要持续检查某个圆环，沿同一条完整边缘画外接矩形，命名后保存规则。检查宽高比时，用 **Remap** 单独框选实装图里的对应部件。

只有一张图时也可以检查圆形失真。要判断与目标之间的差异，需要提供目标图。离线页面不执行命令，也不会调用模型。

## 命令行与自动复测

使用 Bun 1.5.0 或更高版本。命令行支持静态 PNG、JPEG、WebP。仅网页截图和浏览器测试需要 Chromium。

```sh
git clone https://github.com/oddknack/game-ui-qa.git
cd game-ui-qa
bun install --frozen-lockfile
bun run build
bun run demo
```

演示会在 `runs/` 下创建独立样例。第一次检测外圈变形，样例脚本调整布局，再次渲染通过。演示不需要 AI 账号。

```sh
bun run qa scan reference.png render.png report-001
bun run qa check rules.json render.png
```

| 命令      | 用途                                                                                                                    |
| --------- | ----------------------------------------------------------------------------------------------------------------------- |
| `scan`    | 整图或局部掩码（`--roi`/`--ignore`/`--ignore-selectors`/`--shift`/`--align-search`）比对，输出热图、三联图、JSON 与简报 |
| `check`   | 圆形、同心度、像素或宽高比规则检查，支持 `--dom` 选择器绑定与 `--overlay` 标注叠图                                      |
| `capture` | 隔离截屏（自动浏览器回退、`--storage`、`--click`、`--timeout-ms`、`--dpr`、`--viewports`、`--audit` 含坏图与报错体检）  |
| `suite`   | 单浏览器批量跑完整多屏清单，一次输出 `summary.json`、`summary.md` 总分板、交互式 `gallery.html` 画廊与各屏三联对比图    |
| `loop`    | 重新渲染、独立评分、轮次变化对比、可选的 AI 修复和最终功能验证                                                          |

退出码 **0** 表示通过，**1** 表示不匹配或需要复查，**2** 表示输入或执行错误。给 `scan` 加上 `--strict` 可要求尺寸相同、可见像素差异为零。默认门槛为整图平均差 2%、最差局部 12%、画幅偏差 0.5%，可按项目调整。

点击切页后，截图会等待包括 CSS 背景图在内的视觉资源、字体与可见图片就绪。资源卡住超时会中止本次截图。请用目的页特有的元素作为就绪条件，延迟更新的内容可配合 `--wait-ms`。

## 检查细接缝和控件裁切

```sh
bun run qa capture http://127.0.0.1:5173/ 390 844 screen.png '#dialog' \
  --selectors '#icon,#close' --min-visible 0.95 --audit
bun run qa scan reference.png screen.png details --roi 40,60,300,100 --seams 70,3
```

把示例选择器与选区换成目标界面的值。第一条命令要求每个控件经过视口、父级容器裁切后至少保留 95% 的面积。它检查几何边界，无法识别遮挡按钮的不透明浮层。第二条命令检查原稿和截图之间新增的直线边界，示例要求连续至少 70 像素，且每处对比度至少多出 3/255。两图必须同尺寸，建议选择天空、面板等稳定区域。边框位移也会触发，请按 `feedback.md` 的坐标复查。

如果页面应铺满屏幕，可在截图命令中加上 `--audit-bands`。即使没有同尺寸原稿，也能查出两侧或上下近似对称、边界突兀的留白。有意留边的画面请关闭此项。

要让 AI 收到失败原因并继续返修，在任务中设置 `"requireAudit": true`，还可用 `layout` 指定布局文件。截图命令使用 `--dom-out {dom}` 并去掉 `--audit`，让循环读取报告并判断是否返修。详见 [Agent 操作指南](AGENTS.md)。

## 检查素材轮廓、字重与材质高光

复制[规则示例](examples/details.json)，按参考图的真实像素尺寸填写 `size`，分别框选图标、单行文字与反光边缘，也可在离线查看器中框选。

```sh
bun run qa scan reference.png actual.png report-detail --rules examples/details.json
```

在教学条的布局元素上写入 `"avoidOverlapWith": ["action"]` 可防止它与同一布局中 ID 为 `action` 的按钮重叠。[空间检查](docs/reference.md#reserved-space)

网页可在布局元素上写入 `"typography": {"fontWeight": "700"}` 核对实际计算的 CSS，还能指定字体列表、字号、行高、字距和描边。[字体检查](docs/reference.md#computed-typography)

打开 `details.png` 看差异位置。青色代表实装缺少的部分，红色代表实装多出的部分。打开 `report.json` 查看轮廓缺失与新增比例、估算笔画宽度、高光能量与中心。字重检查要求文案、字号和状态一致，无法从像素确定字体名称或 CSS 数值。高光检查只测亮度分布，避免把白字和发光特效框进金属边缘。参考信号不足会要求复核。任一区域未通过都会阻止整体验收，即使整图平均差已很低。[测量说明](docs/reference.md#reference-detail-rules)

轮廓反馈会列出检测区域内的边缘范围和中心偏移。给图标单独划框，有助于区分素材缩放错误与位置偏移。

在批量结果页可筛选没有整图分数的页面。展开卡片可查看未通过项、误差贡献和可用的位移建议。

## 排出修复顺序

提供布局文件后，`report.json` 中的 `contributions` 会按每个区域对整图平均误差贡献的百分点排序。小图标的局部误差可能很高，但偏移的面板对整页的影响可能更大。先读 `feedback.md`，再对照叠图。未被布局框覆盖的像素归入 ID 为 null 的区域。重叠区域的计算方式见[参考文档](docs/reference.md)。

布局检测配合 `--align-search 12` 可估计各控件独立的位移方向。移动建议以截图像素表示，每次都要重拍核验。给固定标题或按钮的布局项设置 `"noOverflow":"both"`，即使浏览器让超出边框的内容继续显示，也能检测到越界。

## 对照两次批量检测

```sh
game-ui-qa suite screens.json runs/before
# 保持参考图与测试条件不变，修复游戏后再跑一次。
game-ui-qa suite screens.json runs/after
game-ui-qa triage runs/after/summary.json --baseline runs/before/summary.json --goal-mean 5
```

追加 `--json` 可让 AI 读取修复队列。省略 `--baseline` 可以只分析一轮。请使用当前版本新采集的报告。批量检测退出码为 1 时仍应保留报告。整图目标独立统计，原有严格检查继续生效。缺页、条件变化、局部检测和缺图的处理见[对照规则](docs/reference.md#suite-triage)。

动画场景可对同一份修改前的代码重复采集，在 `--baseline` 之外追加 `--repeat runs/before2/summary.json`。报告保留原始差值与基线波动范围，整图目标与新增缺陷仍单独检查。

## 让 AI 自动修复

```sh
bun --bun playwright install chromium
bun run qa capture http://127.0.0.1:5173/ 390 844 actual.png '[data-qa-ready]'
bun run qa loop examples/job.json
```

先将参考图放到 `examples/reference.png`，自行启动本机预览，并调整 [示例配置](examples/job.json) 里的地址、尺寸和就绪选择器。只有目标页面准备好后，就绪元素才应可见。其他引擎只需提供能生成新 PNG 的渲染命令。

示例默认只生成修复单。允许 AI 写入时，在可信配置中指定 `fix` 命令及 `scope` 修改范围。每轮会生成新截图、检测结果和修复单。重复失败截图、连续两轮未改善或达到轮数上限时会停止，保留证据。详见 [Agent 操作手册](AGENTS.md) 与 [参数说明](docs/reference.md)。

**任务文件可以执行本机程序。** 运行前检查每条命令，建议使用隔离工作区。模型适配器可能向服务商发送图片并产生费用。单张位图无法唯一确定原始图层、字体和交互意图。验收前固定语言、动画时间、测试数据和视口，并另行测试按钮行为。

## 参与开发

```sh
bun --bun playwright install chromium
bun run verify
bun run demo
```

应用、构建脚本、打包器和测试统一使用严格模式的 TypeScript。在干净的 Git 仓库中构建后，运行 `bun run package:release` 可在本地生成 ZIP、HTML 和 SHA256SUMS。打包依赖 Git、zip 和 unzip。

浏览器与命令行共享 TypeScript 核心，构建后的离线页面位于 `dist/game-ui-qa.html`。参阅[贡献指南](CONTRIBUTING.md)、[安全说明](SECURITY.md)与 [MIT 许可证](LICENSE)。

### 冻结实机页面的对照稿

在套件或单屏设置 `exactSize: true`，同宽高比但像素尺寸不同也会失败。单屏可用 `referenceSha256` 固定原始 PNG 的小写 SHA-256，文件变化时以错误退出。将清单保存在实施目录之外。编译器输出的 `game-suite.json` 已为每个视口设置这两项。

`changedPct` 表示参与比较的像素中有任何可见差异的比例。一个通道相差一级和丢失图标上的一个像素都计一次。请同时检查整图平均色差 `mean`、最差区块 `peak` 与 DOM 审计。严格复刻时不要设置遮罩、裁剪或容许偏移。

在单图、套件和修复循环中，可用 `limits.changedPct` 设置 0 到 100 的独立差异像素门槛。例如 `{"exactSize":true,"limits":{"mean":1,"changedPct":1}}` 要求两项都不超过 1%。布局检查会测量标记了 `aria-hidden` 但实际绘制的装饰层，交互审计仍跳过 inert 元素。

页面横向溢出时，DOM 报告会提示右边缘与文档宽度吻合的元素。即使截图完全一致，非交互的底层也可能撑宽页面。候选元素仅供定位，需复测确认。

### 动态页面定帧

给 suite 中需要定帧的页面增加以下配置。完整示例见英文说明。

```json
{
  "frame": {
    "epochMs": 1780000000000,
    "seed": 42,
    "stepMs": 48,
    "advanceMs": 736,
    "boot": "#start"
  },
  "clicks": ["#start"],
  "ready": "#board",
  "exactSize": true,
  "limits": { "changedPct": 1, "mean": 1 }
}
```

页面以暂停的 UTC 时钟启动。可选的 boot 元素需要在没有定时器推进时就能挂载。每次点击前推进 stepMs（默认 0）。移开鼠标并按实际时间等待素材，再推进 advanceMs。两项均允许 0 到 30000 毫秒。CSS 和 Web Animations 停在 advanceMs，最终 ready 元素此时必须可见。摘要保留定帧参数，DOM 快照包含绘制样式。

对照与实测应使用同一份存档、32 位无符号 Math.random 种子、视口、字体和浏览器。网络、工作线程、视频和 GPU 仍可能产生波动。冻结参考前请复测。同帧通过仅覆盖所测时刻，需另测动画流畅度与交互。

## 源码结构

按采集、像素对比、几何校验、报告和自动化流程组织源码，保留离线查看器和命令行入口。
