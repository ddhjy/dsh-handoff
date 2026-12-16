# DSH 会话交接插件

点击一条 `dsh-handoff://open` 链接，DeepSeek Harness 会打开指定工作目录的新会话，并把提示词放进可编辑的输入框。点击发送前，内容保存在草稿中。链接不带提示词时只打开新会话，输入框留空。

## 从 GitHub 安装

在 macOS 版 DeepSeek Harness 打开 **插件 → 添加插件 → 安装第三方插件**，将下面这一行粘贴到 **包名或地址**，点 **安装 → 立即启用**。

```text
https://github.com/ddhjy/dsh-handoff
```

插件 1.2.1 支持 DeepSeek Harness Desktop 0.3.0-rc.2 和 0.2.2-rc.5。

## 升级或重新安装

如果安装时提示 `dsh-handoff@1.2.0` 与 DSH 不兼容，请重新安装。要直接指定修复版，把下面的地址粘贴到 **包名或地址**。

```text
https://github.com/ddhjy/dsh-handoff#v1.2.1
```

如果「已安装插件」里还有旧版，先在插件页卸载旧版，再安装新版。

## 试一条 DeepLink

把下面这一行粘贴到 Arc 或 Safari 的地址栏，按回车。如果浏览器询问是否打开「DSH Handoff」，点「打开」。

```text
dsh-handoff://open?cwd=/Applications&prompt=Hello%20DSH
```

DSH 会以 Mac 自带的「应用程序」目录为工作目录打开新会话。输入框中会出现 `Hello DSH`，你可以编辑草稿，点「发送」后才会发出。

去掉 `&prompt=…`，只留 `dsh-handoff://open?cwd=/Applications`，DSH 同样打开新会话，输入框是空的。

## 从其他客户端发起交接

用系统默认的 URL 打开方式打开 `dsh-handoff://open?cwd=…&prompt=…`。`cwd` 必传，`prompt` 可以不传，各自最多传一次。

| 参数 | 内容 |
| --- | --- |
| `cwd` | 本机已存在目录的绝对路径。 |
| `prompt` | 可选。填入草稿的 UTF-8 文本，保留换行。不传、为空或只有空白时只打开新会话，输入框留空。宿主接收端上限为 256 KiB，浏览器或消息客户端可能有更短的 URL 长度限制。 |

例如网页可以直接把生成的 URL 用作链接地址。查询参数按 UTF-8 编码，字面上的加号编码为 `%2B`。

```js
const link = new URL('dsh-handoff://open')
link.searchParams.set('cwd', '/Applications')
link.searchParams.set('prompt', '请列出这个目录里的浏览器。')
anchor.href = link.href
```

在 DSH 0.2.2-rc.5 中，原生 `dsh://open` 负责将窗口带到前台。插件包内的 macOS 应用接收 `dsh-handoff://` 链接，解析目录和提示词，再调用插件的本地发送逻辑。macOS 通过应用声明的 URL 类型分发链接。[Apple 的 URL 打开事件文档](https://developer.apple.com/documentation/appkit/nsapplicationdelegate/application(_:open:))

不带提示词的链接从 1.2.0 起支持，更早的版本会弹出报错。这个 macOS 应用的 `CFBundleShortVersionString` 就是插件的版本：调用方要发不带提示词的链接时，可以先向 Launch Services 问到接 `dsh-handoff://` 的应用，读它的版本，低于 1.2.0 就提示用户升级。

## 交接行为

同一目录连续收到多个请求时，插件复用工作区，为每次请求单独创建会话。接收端只写入该会话的草稿。已有会话中的草稿各自保留。

交接数据临时存放在当前用户独占的 `$DSH_HOME/handoff`，默认是 `~/.dsh/handoff`。桌面端领取后清空交接文件的正文，草稿写入并打开后返回回执。请求的有效期为 90 秒。链接出错时，macOS 接收程序会显示错误原因。

需要传递长文本或读取回执的本地调用方，也可以使用原有的 `profiles/desktop/node_modules/.bin/dsh-handoff` 命令。它支持 `--cwd`、`--prompt` 和 UTF-8 标准输入，成功回执包含 `requestId`、`workspaceId` 和 `sessionId`。`--prompt ''` 或空的标准输入只打开新会话。

## 源码验证

在源码目录运行 `node --test` 验证并发领取、撤回、过期和回执。运行 `./macos/build.sh` 验证链接解析，并用 Xcode 工具链构建和本地签名 Apple Silicon 与 Intel 通用的链接接收程序。最后运行 `npm pack` 生成 DSH 安装包。
