# 网页阅读 · Web Reader（Edge 扩展）

读取当前网页的正文或你选中的文字，交给 OpenAI 兼容接口的模型回答；提供浏览器侧边栏面板和页面内悬浮窗两种界面。

## 功能

- **读取整页**：从当前标签页提取正文文字（优先 `article` / `main`，过滤脚本、导航、按钮等），最多取前 20000 字；顶层提取不到文字时会自动尝试可访问的 iframe。
- **读取选中**：只读取你在页面上选中的文字（页内输入框、文本域里的选中文字也支持）。
- **框选识别文字**：点「框选识别」（或在页面空白处点右键 →「网页阅读：框选识别文字」），在页面上拖一个框，自动识别框内文字并追加到文本框；有「读后即答」时会继续把识别结果发给模型（即框选后直接得到回答）。按 Esc 或右键可取消。文字识别在本机离线完成。
- **提问**：把网页文字和你的问题发给模型，流式显示回答；空着问题点「提问」会提示，打开「读后即答」后读取完自动提问（没有问题时自动概括这段文字）。
- **读后即答**：读取后自动把内容发给模型，开关保存在扩展设置里。
- **回答语言**：中文 / English / 跟随原文，可随时切换。
- **界面语言**：右上角按钮在 中文 / English 之间切换（侧边栏与悬浮窗同步）。
- **页面悬浮窗**：可拖动、固定位置记忆、支持收起/关闭，在页面内直接读取当前页并提问。
- **外观**：设置里有背景、文字、边框三个互不影响的透明度滑块；背景色、文字色和弹窗底色都带预设色块，也可直接填 `#RRGGBB`；文字色支持「自动」按背景推导。
- **回答弹窗**：可把回答显示在页面角落的小弹窗里，位置（左上/右上/左下/右下）、宽高、不透明度、底色和「消失时间」秒数（0 为不自动关闭）都能调；回答结束后按设定秒数自动关闭，按住标题栏拖动时暂停计时，松手后重新倒计时。弹窗可以按住标题栏拖动；下次回答会出现在上次拖动的位置（在设置里更换「位置」预设会重置为预设位置）。
- **图片文字识别（OCR）**：离线识别当前网页图片里的中/英文文字；默认不开启，可在设置打开「自动识别图片文字」，或在工具栏/悬浮窗点「识别图片文字」。第一次识别会加载内置的 Tesseract 离线资源，较慢属正常。
- **设置自动保存**：接口地址、模型、API Key、系统提示词等改动后自动保存到浏览器本地存储。

## 安装（Edge）

1. 打开 `edge://extensions`；
2. 打开页面左下（或右上）的「开发人员模式」；
3. 点「加载解压缩的扩展」，选择本文件夹（`web-reader-extension`）；
4. 将「网页阅读 · Web Reader」固定到工具栏。

> 不要直接在资源管理器里解压后双击 html；必须通过 `edge://extensions` 加载解压缩扩展（需要 Edge 114+，侧边栏功能需要 Chromium 的 Side Panel API）。
> 也可以把整个文件夹压缩成 zip 发给别人，对方解压后再「加载解压缩的扩展」。

## 使用

- **侧边栏**：点工具栏上的扩展图标打开右侧面板。首次使用点「设置」填写 API Key（默认接口 `https://api.deepseek.com/v1`，模型 `deepseek-chat`，可换成任意 OpenAI 兼容的 `/chat/completions` 接口）。然后点「读取整页」或「读取选中」，再输入问题点「提问」。
- **页面内悬浮窗**：在侧边栏点「页面悬浮窗」；或在工具栏扩展图标上点右键 →「在页面内打开「网页阅读」悬浮窗」。悬浮窗可拖动标题栏，右上角 ⚙ 会打开设置（侧边栏），`—` 收起，`×` 关闭。翻页或重新加载后需要重新打开悬浮窗。
- **框选识别**：侧边栏工具栏或悬浮窗里点「框选识别」，页面变暗后按住鼠标拖出要识别的区域，松手即开始识别；识别结果会追加到文字框（带 `【图片文字】` 标记），若已打开「读后即答」会自动提问。也可以在页面空白处点右键 →「网页阅读：框选识别文字」直接进入框选。框选时按 Esc 或点右键取消。
- **键盘**：问题输入框里按 Enter 直接提问。

## 隐私与限制

- API Key 只保存在本机浏览器的 `chrome.storage.local` 里，不会上传到除你配置的接口地址外的任何地方。
- 扩展优先读取当前标签页顶层文档；顶层提取不到文字时会尝试可访问的 iframe（跨域不可访问的框架除外）。浏览器内置页面（`edge://`、扩展商店等）和内置 PDF 阅读器内容无法读取。
- 读取整页时优先取正文区域，长页面只取前 20000 字；动态加载的页面请等内容出现后再读取。
- 选中文字读取会记住最近一次非空选区，所以先选字再点按钮也可以。
- 悬浮窗注入需要页面允许扩展执行脚本；浏览器内置页/受限页无法注入。
- 所有请求通过后台 Service Worker 发出，使用扩展的 `host_permissions` 访问你设置的接口。

## 读不了某些页面时

- **PDF 文件**：Edge 内置 PDF 阅读器不允许扩展读取正文。可以复制 PDF 里的文字再提问，或改用网页/HTML 版本。
- **Edge 内置页面**：新标签页、设置（`edge://`）、扩展商店、扩展自身页面都不能读取；请切换到普通网页。
- **提示无法访问某个网站**：打开 `edge://extensions` → 找到「网页阅读 · Web Reader」→ 详情 → 站点访问权限，改成「在所有站点上」，然后重新读取。
- **本地文件打不开**：同样在「详情」里打开「允许访问文件 URL」。
- **提示没有提取到文字**：页面可能是纯图片、Canvas 画布、视频，或内容在无法访问的框架里。
- **框选识别用不了**：浏览器内置页面（`edge://`）和内置 PDF 阅读器不允许扩展截图或注入脚本，无法框选；框选识别第一次使用会加载内置 OCR 资源，稍慢属正常。
- **升级扩展后悬浮窗没反应 / 框选结果没写进文字框 / 回答弹窗不出现**：到 `edge://extensions` 点一下「重新加载」，再刷新已打开的网页。新版会按版本号识别并自动替换页面里旧版的悬浮窗与框选层，回答弹窗也会自动重建；文字框会滚动到新追加的识别结果。
- **内容在 iframe 里**：扩展会自动尝试可访问的 iframe；跨域且禁止访问的框架仍然读不到。

## Files

| 文件 | 说明 |
| --- | --- |
| `manifest.json` | Manifest V3 配置 |
| `background.js` | Service Worker：读取当前标签页文字、流式调用模型、注入悬浮窗、工具栏菜单 |
| `sidepanel.html / .css / .js` | 侧边栏面板 |
| `content.js` | 页面内悬浮窗（Shadow DOM 隔离样式） |
| `region.js` | 按需注入的框选区域脚本（页面内拖框） |
| `toast.js` | 页面内回答弹窗 |
| `theme.js` | 外观配色与亮度计算 |
| `ocr.html / ocr.js` | 离屏文档里运行的离线 OCR |
| `i18n.js` | 中文 / English 文案 |
| `vendor/tesseract/` | 内置离线 OCR 引擎与中英文语言包 |
| `icons/` | 扩展图标 |

## English

**Web Reader for Edge** — read the current page or selected text and ask an OpenAI-compatible model. It offers a side panel and an in-page floating window.

- **Read page**: extracts the main text of the active tab (prefers `article` / `main`, skips scripts/navigation/buttons), up to 20,000 characters.
- **Read page fallback**: when the top document has no extractable text, accessible iframes are tried automatically.
- **Read selection**: reads the selected text on the page, including selections inside text inputs and textareas.
- **Area OCR**: click **Select area OCR** (or right-click the page → **Web Reader: select area to OCR**), drag a rectangle over the page, and the text in that area is recognized and appended to the text box. With **Auto-answer** enabled the recognized text is sent to the model automatically. Press Esc or right-click to cancel. OCR runs locally.
- **Ask**: sends the page text and your question to the model and streams the answer. With **Auto-answer** enabled it asks automatically after reading (and summarizes the text if the question is empty).
- **Answer language**: Chinese / English / Follow source.
- **Interface language**: toggle 中文 / English in the header; the side panel and floating window stay in sync.
- **Floating window**: draggable, remembers its position, collapsible and closable; reads the current page directly.
- **Auto-save**: endpoint, model, API key, system prompt and other settings are saved automatically to local browser storage.
- **Appearance**: background, text and border opacity can be adjusted independently (three sliders); background, text and popup colors have preset swatches and accept `#RRGGBB`; text color can be set to Auto to follow the background.
- **Answer popup**: show answers in a corner popup on the page; position (top-left/top-right/bottom-left/bottom-right), width/height, opacity, background color and auto-hide delay (0 = stay) are configurable. Hold and drag the popup title bar to move it; the next answer appears at the last dragged position (changing the Position preset in Settings resets it).
- **OCR**: offline recognition of Chinese/English text in page images. Off by default; enable "auto recognize images" in Settings or click "Recognize image text" in the panel/floating window. The first run loads the bundled Tesseract assets and is slower.

### Install (Edge)

1. Open `edge://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this folder (`web-reader-extension`).
4. Pin **网页阅读 · Web Reader** to the toolbar.

### Usage

- Click the toolbar icon to open the side panel. Open **Settings** and enter your API key first (default endpoint `https://api.deepseek.com/v1`, model `deepseek-chat`; any OpenAI-compatible `/chat/completions` endpoint works).
- Click **Read page** or **Read selection**, enter a question and click **Ask**.
- For the floating window, click **Floating window** in the side panel, or right-click the toolbar icon → **Open Web Reader floating window**. Drag the title bar to move it; ⚙ opens settings; — collapses; × closes. Reopen it after navigating or reloading.
- **Select area OCR**: click **Select area OCR** in the side panel or floating window, then drag a rectangle over the dimmed page. The recognized text is appended to the text box (with an `[Image text]` marker), and with **Auto-answer** enabled the question is asked automatically. You can also right-click the page → **Web Reader: select area to OCR**. Press Esc or right-click to cancel.
- Press Enter in the question box to ask.

### Privacy and limits

- Your API key is stored only in `chrome.storage.local` on this browser and is sent only to the endpoint you configure.
- The active tab's top document is read first; accessible iframes are tried as a fallback (cross-origin frames that deny access remain unreadable). Browser-internal pages (`edge://`, add-on stores, etc.) and the built-in PDF viewer are not accessible.
- Long pages are truncated to the first 20,000 characters. Wait for dynamically loaded content before reading.
- The floating window cannot be injected into restricted or browser-internal pages.
- **Area OCR**: browser-internal pages (`edge://`) and the built-in PDF viewer cannot be captured or scripted, so area selection is unavailable there. The first use loads the bundled OCR assets and may be slower.
- **After updating the extension, the floating window stops responding / OCR text does not appear / the answer popup stops appearing**: open `edge://extensions`, click **Reload**, then refresh the page. The new version detects and replaces stale floating-window and region-selection scripts injected by older versions, and rebuilds the answer popup; the text box scrolls to appended OCR text.
- Model requests are made from the background service worker using the extension's host permissions.

### When a page cannot be read

- **PDF files**: the built-in Edge PDF viewer does not allow extensions to read the document. Copy the PDF text and ask with it instead, or use the HTML version.
- **Built-in Edge pages**: new tab, settings (`edge://`), add-on stores and the extension's own pages cannot be read; switch to a normal web page.
- **"Cannot access this site"**: open `edge://extensions` → Web Reader → Details → Site access, choose **On all sites**, then try again.
- **Local files**: in the same Details page, enable **Allow access to file URLs**.
- **"No text extracted"**: the page may be images only, a Canvas, a video, or content inside a frame that cannot be accessed.
- **Content inside an iframe**: accessible iframes are tried automatically; cross-origin frames that deny access remain unreadable.
