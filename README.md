# AI 工作看板 · AI Agent Dashboard

在 Mac 上运行服务，用同一 Wi-Fi 下的手机查看 **Codex、Gemini 和 Muse**。一个页面同时显示剩余额度、读取时间和任务状态，无需依次切换三个客户端。手机竖屏上下排列，横屏和电脑并排显示。

<p align="center"><img src="docs/mobile.jpg" width="330" alt="小米 14 实机截图，Codex 显示重置时间，Gemini 为灰色历史快照，Muse 显示周额度和额外词元"></p>

## 怎么看

| 工具 | 额度来源 | 任务状态来源 |
| --- | --- | --- |
| Codex | 通过本机 Codex CLI 查询 5 小时和每周额度、重置时间 | 可选的 Codex 生命周期 hooks |
| Gemini | Antigravity 的 Settings → Models，读取 5 小时和每周剩余 | 本机 Antigravity 会话摘要 |
| Muse | 设置 → 通用，读取周用量及额外词元 | 本机主聊天缓存，仅能识别部分状态 |

红灯表示待确认，黄灯表示进行中，绿灯表示已结束。全灰表示证据不足或尚未连接。任务灯和额度独立工作，页面只显示汇总。

**页面连接时间与额度读取时间不同。** 手机前台约每 4 秒更新页面，Codex 默认每分钟查询。可选的 QuotaReader 每 10 秒检查两个已打开的额度页，数字变化时写入，相同读数约每分钟记录一次。它不会主动刷新厂商页面。关闭设置页超过 5 分钟后，上次读数会保留为灰色「历史快照」，可能已跨过额度重置时间。重新打开对应页面可获取新读数。

## 快速开始

准备一台 Mac、Node.js 20 或更高版本，以及已登录的 Codex CLI。服务使用 Node 内置模块，无需安装 npm 依赖。建议把项目放在个人目录中，避免放进共享文件夹。

在「终端」执行以下命令。使用 ZIP 下载时，解压后进入项目目录，直接执行最后一行。

```sh
git clone https://github.com/zhangcongchen/ai-agent-dashboard.git
cd ai-agent-dashboard
npm run start:lan
```

1. 保持终端开启，手机与 Mac 连到同一可信网络。
2. 在手机浏览器打开终端打印的完整「手机访问地址」，可添加到主屏幕。只有本机查看时，改用 `npm start`。
3. 在终端按 Control + C 可停止服务。若 8765 已占用，可运行 `PORT=8877 npm run start:lan`。

**不要公开手机访问地址。** 地址含个人访问密钥，局域网模式使用明文 HTTP。请勿转发端口到公网。分享项目请复制 GitHub 仓库地址。

## 接入 Gemini 和 Muse

安装 Xcode 命令行工具并使用支持 macOS 27.3 权限接口的 SDK。在项目目录另开一个终端窗口，首次运行以下命令。

```sh
npm run reader
open build/QuotaReader.app
```

- 保留 App 在 build 目录。后续只需第二行。点击 Mac 菜单栏「额度」查看读取结果。
- 在「系统设置 → 隐私与安全 → 系统与 App 保护覆盖」中添加刚编译的 QuotaReader，点其右侧 ⓘ，在弹窗内点 ＋，只添加要读取的 Gemini 或 Muse。系统版本不同，名称可能变化。无需授权控制整台 Mac。
- 打开上表对应的额度页，等待约 20 秒。也可以选择「本机导入额度截图」，导入最近 5 分钟截取的用量区域，核对后确认。
- 额度页文字按英文 Gemini 和中文 Muse 适配。客户端更新、切换语言或权限变化可能影响识别。看板不会替用户发送提示词。

## 任务灯与排查

Codex 任务灯为可选功能。运行 `node scripts/hooks.mjs` 生成配置预览。审阅后将 hooks 中的条目合并到个人目录下的 `.codex/hooks.json`，保留已有配置。在支持这些事件的 Codex CLI 中通过 `/hooks` 逐项审阅并信任，随后重启看板并开启新任务。未配置信任时保持灰灯，不影响额度查询。

| 现象 | 检查方法 |
| --- | --- |
| 手机无法访问 | 确认 Mac 未睡眠、地址含密钥、Wi-Fi 未隔离设备，且使用局域网启动命令 |
| Codex 额度为空 | 运行 `codex --version`，确认已登录且支持 app-server。可用 CODEX_BIN 指定路径 |
| Gemini 或 Muse 数字变灰 | 查看「额度」菜单的授权提示，再打开对应设置页并核对时间 |
| 额度正常但灯全灰 | 当前客户端可能没有可用任务信号。Muse 只检查主聊天，灰灯不能推断任务已结束 |

## 开发和隐私

运行 `npm test` 检查额度换算和任务状态，需要 Python 3。网页在 public 目录，服务入口为 server.mjs，Mac 读取工具源码在 reader 目录。详见 [数据与安全说明](SECURITY.md)。

这是独立的个人项目，与各厂商没有隶属关系。GitHub 仅存放源码和示例截图，使用者各自在本机运行。
