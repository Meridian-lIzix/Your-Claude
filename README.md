# Your Claude

本地可视化 **Claude Code** 的对话历史、Token 用量与额度的轻量面板。

在浏览器里以仪表盘的形式查看：累计/当日消费、Token 用量、请求数、缓存命中率、磁盘占用、按模型分布、用量趋势、活跃热力图，以及每一段对话的完整历史与费用账单。数据全部来自你本机 Claude Code 的本地文件，**不联网上传任何地方**。

![仪表盘总览](docs/dashboard.png)

## ✨ 特性

- **仪表盘**：消费、Token、请求数、缓存命中率、平均响应、磁盘占用等指标；模型分布环图、用量/消费趋势、最近使用。
- **额度**：读取官方额度（5 小时窗口 / 7 天窗口）与本地会话统计、活跃热力图。
- **对话浏览**：按文件夹分组浏览所有会话，可折叠/展开；点开查看完整对话、重启指令、本次对话的费用账单。
- **🧾 打印账单**：把一段对话的用量结算成一张热敏小票（见下）。
- **纯本地**：只读取本机 `~/.claude` 下的数据，不联网上传。

## 🧾 打印账单 —— 给每段对话开一张小票

这是一个有仪式感的小功能：在任意一段对话里点「打印账单」，程序会把这次对话的 Token 明细与理论消费，**现场"打印"成一张复古热敏小票**——像素吉祥物、`THANK YOU FOR CODING`、收据编号、逐项 Token、费用估算、条形码一应俱全，并带有从打印机吐纸的动画。小票会自动保存为 PNG 到你的桌面，随手截图分享或收藏。

一段酣畅的 coding，值得一张属于它的账单。

![打印账单](docs/receipt.png)

## 依赖

**无任何第三方依赖**，仅使用 Node.js 内置模块。你只需要：

- [Node.js](https://nodejs.org/) **16 或更高版本**

**无需 `npm install`**，下载即用。

## 使用方法

### 方式一：任意平台（推荐）

```bash
node server.js
```

然后浏览器打开 **http://127.0.0.1:8788**

### 方式二：Windows 一键启动

双击 **`Run Your Claude.bat`**，选择 `1` 即可在当前窗口启动；关闭窗口即停止。

### 方式三：Windows 开机后台自启（可选）

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

会注册一个登录自启项，在后台静默运行（带看门狗自动守护）。卸载：

```powershell
powershell -ExecutionPolicy Bypass -File uninstall.ps1
```

## 数据来源

程序自动读取当前用户目录下的 Claude Code 数据，**无需配置**：

- 对话文件：`~/.claude/projects/`
- 本地账户概况：`~/.claude.json`
- 活跃会话心跳：`~/.claude/sessions/`
- 官方额度（可选）：`~/.claude/.credentials.json`

因此本工具面向**已在本机使用 Claude Code** 的用户。

点左上角 logo，可以在 **Claude Code**、**Grok** 和 **Gemini (AGY)** 之间切换。Grok 读取本机 `~/.grok/sessions`，界面改为 xAI 的白底黑字，功能与 Claude 面板相同：对话、仪表盘、用量、自定义定价、账单、实时会话和账户概况。Grok 没有本地官方额度文件，用量页只显示本地会话统计，不会请求 xAI。自定义定价写在 `data/grok-custom-pricing.json`，与 Claude 分开；未启用时费用按会话里记录的 `costUsdTicks` 计算。

Gemini (AGY) 读取本机 Google Antigravity（CLI / 桌面版 / IDE）的会话：`~/.gemini/antigravity*/brain/<会话 ID>/.system_generated/logs/transcript*.jsonl`，标题、工作区与运行状态来自同目录的 `conversation_summaries.db` 与 `annotations/`（只读；SQLite 读取需要 Node.js 22.5+，更低版本会自动回退为批注标题或首条提问）。界面使用 Google Material 风格的浅色蓝白配色与四色图表。恢复命令为 `agy --resume`。Gemini 没有本地官方额度文件，用量页只显示本地会话统计，不会请求 Google；内置 Gemini 单价为估算值，可在设置页自定义，保存在 `data/agy-custom-pricing.json`，与 Claude / Grok 分开。实时会话只返回白名单字段，不返回进程 PID、端口、CSRF 令牌或完整工作目录。

新增的本地账户与实时会话数据均为只读。服务端只按白名单返回界面所需字段，不返回机器标识、账户 UUID、组织 UUID、PID 或完整工作目录；邮箱与组织名称默认脱敏，身份明文默认不下发。

## 配置

编辑 `config.json`：

```json
{
  "host": "127.0.0.1",
  "port": 8788,
  "openBrowserOnInstall": true,
  "localData": {
    "enabled": true,
    "revealIdentity": false
  }
}
```

`localData.enabled` 控制本地账户与实时会话接入；`localData.revealIdentity` 仅在服务和请求都来自回环地址时允许前端切换显示邮箱及组织明文。

也支持环境变量覆盖：

| 变量 | 作用 | 默认 |
|---|---|---|
| `CHATS_HOST` | 监听地址 | `127.0.0.1` |
| `CHATS_PORT` | 监听端口 | `8788` |
| `CLAUDE_DIR` | Claude Code 数据目录 | `~/.claude` |
| `CLAUDE_JSON` | 本地账户概况文件 | `~/.claude.json` |
| `CLAUDE_PROJECTS_DIR` | 对话文件目录 | `~/.claude/projects` |
| `CLAUDE_SESSIONS_DIR` | 活跃会话心跳目录 | `~/.claude/sessions` |
| `GROK_HOME` | Grok 主目录 | `~/.grok` |
| `GROK_SESSIONS_DIR` | Grok Build 会话目录 | `~/.grok/sessions` |
| `GEMINI_HOME` | Gemini / Antigravity 主目录 | `~/.gemini` |
| `AGY_DATA_DIR` | 只读取指定的单个 Antigravity 数据目录（含 `brain/`） | 自动扫描 `antigravity*` |
| `CHATS_RECEIPT_DIR` | 账单导出目录 | 桌面 |

## 目录结构

```
server.js          HTTP 服务入口
watchdog.js        后台守护（自启模式用）
lib/               解析、定价、额度等逻辑
public/            前端页面（HTML / CSS / JS）
data/              本地配置（自定义定价等）
docs/              截图
config.json        主配置
install.ps1        Windows 自启安装
```

## 许可

本项目原创源码与原创设计采用 [MIT License](LICENSE) 许可。MIT 许可仅覆盖本项目版权人有权许可的原创源码与原创设计；第三方名称、商标、Logo、图标、字体及其他品牌资源不在此授权范围内。排除项与第三方许可详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 免责声明

本项目是非官方社区项目，与 Anthropic、xAI、Google 不存在隶属关系，亦未获得 Anthropic、xAI 或 Google 的赞助或背书。Gemini、Antigravity、Google 及相关名称和标识归其相应权利人所有。Claude、Claude Code、Anthropic、Grok、xAI 及相关名称和标识归其相应权利人所有。`public/grok-logo.png` 是未经改动的 Grok 图标，不在本项目 MIT 许可范围内。

将第三方名称和品牌资源排除在本项目 MIT 授权范围之外，不构成、替代或暗示任何品牌、商标或 Logo 使用许可。本项目不声明已经获得 Anthropic 的品牌授权；任何使用、修改或再分发相关品牌资源的行为，均应由使用者自行确认并取得所需许可。
