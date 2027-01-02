# LearnHarness 简体中文补丁（本地换文件，不重新编译）

适用于已安装的 LearnHarness 0.9.3（Electron 44 + Next.js 16，Windows 未签名）。
应用本身没有 i18n/语言包机制，本补丁采用「本地换文件 + 运行时翻译」实现界面汉化，
并通过应用自带的提示词覆盖机制让 AI 用简体中文教学。

## 组成

| 文件 | 作用 |
| --- | --- |
| `zh-i18n.js` / `zh-dict.json` | 运行时 DOM 翻译脚本（约 1287 条词典 + 动态规则，含 4 个社区插件），放在 `resources/server/standalone/public/zh-i18n.js` |
| `plugin-dict.json` / `plugin-rules.json` | 社区插件（activity-heatmap / backdrop / study-timer / usage-tracker）汉化词典、动态规则与后处理规则（仅构建输入，随 `zh-i18n.js` 合并生成） |
| `apply_patch.py` | 在 Next 根 chunk（`build-manifest.json` 的 `rootMainFiles`）开头注入 1 行 loader，加载 `zh-i18n.js`；自动备份原 chunk 到 `backup/chunks/` |
| `rebuild_asar.py` | 重打包 `resources/app.asar`，把 Electron 原生菜单/右键菜单的 6+ 项 label 汉化（role 行为不变，重算 integrity）；原 asar 备份到 `backup/app.asar` |
| `apply_prompts.py` | 在 `%APPDATA%\LearnHarness\data\prompts\` 写入 `system-prompt.md`、`shared/10-voice.md`、`practice/00-base.md` 的中文覆盖版，并在 `data/settings.json` 的 `agent.prompts` 打开对应开关；原 settings 备份到 `backup/settings.json` |
| `apply_all.py` | 一键 apply / restore / status |
| `backup/` | 所有原始文件备份（chunk、app.asar、settings.json） |
| `prompts/` | 提示词覆盖源文件（由 `scripts/make_prompt_overrides.py` 生成） |

## 使用

先**完全退出 LearnHarness**（应用运行时 `app.asar` 被锁定、`settings.json` 会被覆盖）：

```bash
python patch/apply_all.py apply     # 应用全部汉化
python patch/apply_all.py status    # 查看状态
python patch/apply_all.py restore   # 还原全部原始文件
```

然后重新启动 LearnHarness 即可看到中文界面。还原后重启恢复英文。

单独步骤（可选）：

```bash
python patch/apply_patch.py apply|restore|status     # 仅界面 DOM 翻译
python patch/rebuild_asar.py [--restore|--verify]    # 仅 Electron 原生菜单
python patch/apply_extractor.py apply|restore|status # 后台知识图谱提取
python patch/apply_prompts.py apply|restore|status   # 仅 AI 中文提示词
```

## 更新应用后

- 应用手动更新/重装会覆盖 `resources/` 与 `app.asar`；重新运行 `apply_all.py apply` 即可。
- `apply_patch.py` 从 `.next/build-manifest.json` 动态读取 `rootMainFiles`，版本变化后 chunk 文件名改变也能自动定位。
- 词典/规则在 `scripts/make_zh_i18n.py` + `patch/extra-dict.json` + `patch/plugin-dict.json`（社区插件词典）+ `patch/plugin-rules.json`（插件动态规则/后处理规则），改完运行 `python scripts/make_zh_i18n.py` 重新生成 `patch/zh-i18n.js`（双补丁目录需同步 `plugin-dict.json`、`plugin-rules.json`、`zh-i18n.js`、`zh-dict.json`）。

## 原理与限制

- **界面翻译**：`zh-i18n.js` 用精确词典 + 少量正则规则替换文本节点和 `placeholder`/`title`/`aria-label`/`alt`/`data-placeholder`/`aria-placeholder` 属性；`MutationObserver` 处理动态内容。跳过 `.lh-prose`（AI 教学内容）、`code/pre`、`katex`、输入区文本，避免误翻用户内容。
- **首屏**：SSR 后 React hydration 会短暂写回英文，脚本在 400ms/1200ms/2500ms 重新扫描并持续监听，最终显示中文（可能有短暂英文闪烁）。
- **canvas**：图谱 canvas 里的节点/聚类标签属于内容（来自会话名/文件/命题），不是固定 UI 文案；AI 中文教学后新内容为中文。
- **社区插件**：4 个已安装社区插件（activity-heatmap、backdrop、study-timer、usage-tracker）通过 `zh-i18n.js` 的扩展词典 + 正则规则 + 后处理规则翻译，不修改插件 `dist` 文件，因此插件 revision、来源识别与更新检测不受影响；插件升级若新增英文文案，补 `plugin-dict.json` / `plugin-rules.json` 后重新生成即可。后端返回的错误详情与数据内容（模型名、会话标题、来源原因等）保持原样。
- **保留英文**：品牌名、模型名、主题名（Catppuccin 等）、提供商名、token 数等。
- **AI 教学中文**：仅覆盖 teacher/prober/practice/side-chat 的提示词片段；后台提取器另由 `apply_extractor.py` 修改安装目录中会话和笔记共用的提交提示词，要求名称和陈述使用简体中文，公式和原文别名保留。重启生效，不追溯改写已有图谱。
- **回滚**：`restore` 可完整还原；备份在 `patch/backup/`。
