<p align="center"><img src="assets/codex.png" alt="额度悬浮窗图标" width="72"></p>
<h1 align="center">Codex &amp; DeepSeek 额度悬浮窗</h1>
<p align="center">在 Windows 桌面查看 Codex 剩余额度和 DeepSeek API 余额。</p>
<p align="center">
  <a href="https://github.com/Lucy-xiang-a/codex.and.deepseek_quota_tools-v1.02/releases/tag/v1.03"><img alt="版本 v1.03" src="https://img.shields.io/badge/版本-v1.03-236447?style=flat-square"></a>
  <img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-2671bf?style=flat-square">
  <img alt="便携版" src="https://img.shields.io/badge/运行方式-免安装-555b66?style=flat-square">
</p>
<p align="center"><a href="https://github.com/Lucy-xiang-a/codex.and.deepseek_quota_tools-v1.02/releases/download/v1.03/Codex-Quota-1.0.3-win-x64.zip"><strong>下载 Windows x64 便携版</strong></a> · <a href="#首次配置">首次配置</a> · <a href="#日常操作">日常操作</a> · <a href="#从源码构建">从源码构建</a></p>
<p align="center"><img src="docs/screenshots/compact-both.png" alt="浅色迷你条并排显示 Codex 5 小时、周额度和 DeepSeek 余额" width="630"></p>

## 下载与启动

1. 从 [v1.03 Release](https://github.com/Lucy-xiang-a/codex.and.deepseek_quota_tools-v1.02/releases/tag/v1.03) 下载 `Codex-Quota-1.0.3-win-x64.zip`。
2. 将 ZIP **完整解压**到一个文件夹，再双击其中的 `Codex 额度.exe`。运行时保留 EXE 旁边的 `resources`、`locales` 和运行库文件。
3. 默认会在主屏幕左下角看到迷你条。点齿轮打开偏好设置后，即可切换额度类型和主题。

适用于 **Windows 10 / 11 x64**。便携版无需安装、管理员权限或额外安装 Node.js / pnpm。升级时先在托盘退出旧版，再解压新版运行，同一 Windows 用户的本机设置会继续使用。

## 首次配置

| 要查看的内容 | 配置方法 |
| --- | --- |
| **仅 Codex** | 安装 [Codex CLI](https://developers.openai.com/codex/cli/)，在终端运行 `codex --version` 确认可用，再用 `codex login` 登录 ChatGPT 账号。在偏好设置选择 **仅 Codex**。 |
| **仅 DeepSeek** | 在 [DeepSeek 开放平台](https://platform.deepseek.com/api_keys) 创建 API Key。打开偏好设置，选择 **仅 DeepSeek**，向下滚动到 **DeepSeek API Key**，粘贴后点 **保存**。 |
| **两者并排** | 完成以上两项，选择 **两者并排**。Codex 显示剩余百分比，DeepSeek 显示人民币余额。 |

默认每 **60 秒**刷新一次。偏好设置里可选 15 秒、30 秒、60 秒或 5 分钟。详情页底部和系统托盘也可以手动刷新。

## 日常操作

| 操作 | 效果 |
| --- | --- |
| 拖动迷你条到屏幕左边缘或右边缘并松手 | 缩成置顶圆球。 |
| 按住圆球上下拖动 | 沿当前屏幕边缘移动，松手停在该处。 |
| 轻点圆球，或聚焦后按 Enter | 恢复迷你条。 |
| 点迷你条的「收回圆球」 | 回到本次运行最后停靠的位置。首次收回靠当前屏幕左侧。 |
| 点迷你条的展开箭头 | 查看额度详情、重置时间和连接状态。 |
| 拖迷你条右侧边缘或右下角 | 右侧边缘单独调宽，右下角等比缩放。尺寸随设置保存。 |
| 关闭从圆球打开的详情或偏好设置 | 收回到圆球。详情页的最小化按钮可将详情放到任务栏。 |
| 在托盘选择「退出组件」 | 结束悬浮和自动刷新。 |

圆球默认显示 **Codex 5 小时**额度，**仅 DeepSeek** 模式下显示余额。圆球和迷你条持续置顶，详情和偏好设置的置顶由「浮于窗口上方」开关控制。偏好设置也支持开机启动和浅色、深色、跟随系统三种外观。重启后仍按设定的启动视图显示在主屏幕左下角，圆球位置只在本次运行中记忆。

| 贴边圆球 | 偏好设置 |
| :---: | :---: |
| <img src="docs/screenshots/docked-v1.03.png" alt="深色贴边圆球显示 Codex 5 小时剩余额度" width="96"> | <img src="docs/screenshots/settings-v1.03.png" alt="浅色偏好设置，展示刷新间隔、额度类型和 DeepSeek API Key 的设置入口" width="300"> |

上方截图使用演示数据。

## 常见问题

### 为什么只看到 30 天额度，或者没有周额度？

周期由 Codex 账号和套餐返回。组件按实际周期显示；无数据用 `--`，额度确实用尽时显示 `0%`。

### 看到「旧值」或提示登录过期怎么办？

「旧值」是上次成功读取的缓存。先手动刷新。如果 Codex 仍提示登录过期，在终端重新运行 `codex login`，然后回到组件刷新。

### DeepSeek 余额不更新怎么办？

确认 API Key 已保存且仍然有效，再从详情页或托盘手动刷新。可在偏好设置中清除旧 Key 后重新保存。

### 为什么 GitHub 源码页没有 EXE？

源码和测试在主分支。运行所需的完整 Windows 目录已经压缩在 [Releases 下载附件](https://github.com/Lucy-xiang-a/codex.and.deepseek_quota_tools-v1.02/releases/tag/v1.03) 中。

## 数据与配置

- Codex 额度通过本机已登录的 `codex app-server` 读取，组件不会复制或保存 Codex 的 OAuth 登录凭据。
- DeepSeek Key 仅在保存后写入本机配置，并用于请求 DeepSeek 的余额接口。配置文件还保存外观、尺寸和最近一次额度快照。
- Windows 默认配置路径为 `%APPDATA%\codex-quota-widget\state.json`。文件可能包含 DeepSeek Key，请勿上传或分享。

## 从源码构建

在 Windows x64 上安装 [Node.js](https://nodejs.org/) 和 [pnpm](https://pnpm.io/)。当前构建使用 Node.js 24 和 pnpm 11。

```powershell
git clone https://github.com/Lucy-xiang-a/codex.and.deepseek_quota_tools-v1.02.git
cd codex.and.deepseek_quota_tools-v1.02
pnpm install --frozen-lockfile
pnpm test
pnpm dev
```

生成便携包时运行：

```powershell
pnpm package:win
```

产物在 `release-final/` 下。可直接从 `win-unpacked/` 启动，或分发完整的 `Codex-Quota-1.0.3-win-x64.zip`。GitHub 发布标签为 **v1.03**，对应程序版本 **1.0.3**。
