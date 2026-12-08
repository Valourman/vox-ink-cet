# ADR 0001：音频走 `cet6-audio://` 自定义协议

- **状态**：已采纳（M2 起生效，至 `v0.4.1` 持续演进；实现见 `src/main/protocol/audio.protocol.ts` 与 `src/main/index.ts`）
- **背景**：渲染进程拿不到文件系统能力，但音频必须由渲染进程直接加载（体积大，走 IPC 搬运会占满主线程）。两条旧路都不可行：开发态渲染源是 `http://localhost`，`file://` 资源被 CORS 拦掉；放开 `webSecurity` / CSP 的 `file:` 等于全局削弱安全边界。打包态音频还在 `app.asar` 里，路径含 `.asar` 段，Chromium 对 asar 虚拟路径的 `file://` 支持不可依赖。同时需要 `Range` 支持，否则 30 分钟的音频无法 seek。
- **决策**：注册私有 scheme `cet6-audio`（`standard` + `secure` + `supportFetchAPI` + `stream` + `corsEnabled` + `bypassCSP: false`，**必须在 `app ready` 之前** `registerSchemesAsPrivileged`，ready 之后 `protocol.handle` 接管）。URL 形如 `cet6-audio://local/?p=<encodeURIComponent(绝对路径)>`——用 query 而非 path 承载路径，绕开 URL 规范化对 Windows 盘符、反斜杠、`%2F` 的干扰。handler 内做三件事：解析后路径必须落在 `getAllowedAssetsRoots()` 的某个根之下（路径穿越兜底，Windows 大小写不敏感比较）、支持单区间 `Range` 返回 `206` 与 `HEAD`、按扩展名给 MIME。绝对路径由主进程 `resolveAssetFile(file_path, level)` 产生，渲染进程只见 URL。
- **演进与安全加固（`v0.2.0`–`v0.4.1`）**：
  - **双层软链防穿越与扩展名白名单**：除词法路径前缀校验外，新增 `fs.realpathSync` 规范化真实路径校验防止符号链接越权；仅放行音频扩展名 MIME 白名单（`.opus` / `.m4a` / `.mp3` / `.wav` 等），非音频扩展名直接返回 `403`。
  - **响应头与流生命周期收口**：仅在开发态按 `ELECTRON_RENDERER_URL` 回显 `Access-Control-Allow-Origin` 并附加 `Vary: Origin`，统一设置 `Cache-Control: no-store`；流读取绑定 `request.signal` 的 `abort` 事件及时销毁文件描述符。
  - **放行范围扩充**：`getAllowedAssetsRoots()` 现覆盖三类受控资产根——真题听力目录（`cet4`/`cet6`）、白噪音目录（`getAmbientRoots()`）以及在线词汇发音本地缓存目录（`getPronunciationCacheDir()`）。
- **后果**：
  - 收益：渲染进程零文件系统能力；`Range` 可用，seek 正常；CSP 不必放开 `file:`；越权与软链访问被显式拒绝并打日志。
  - 代价：多一层自维护实现（MIME 表、Range 解析、CORS 头、206/416 分支）；只接受 `GET/HEAD/OPTIONS`；scheme 注册时机写错会直接报 `URL scheme not supported`；协议层错误不会进 IPC 错误通道，排查要看主进程日志。
  - 约束：素材或白噪音根目录集合变化后必须 `invalidateAssetRoots()`，否则放行名单是旧的。
- **失效条件**：Electron 移除 `protocol.handle` 或改掉 `registerSchemesAsPrivileged` 语义；或素材改为远程 CDN / 本地 HTTP 服务分发（协议层不再需要）；或渲染进程获得受控的本地文件读取能力（如 `File System Access`）且能覆盖 asar 内路径。任一条件成立即重评本决策。
