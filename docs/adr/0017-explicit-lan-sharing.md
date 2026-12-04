---
status: accepted
date: 2026-11-06
---

# 通过显式授权的局域网入口共享实例

## 背景

单用户实例可以通过主机上的反向代理供受信设备访问。启用共享前，所有者需要明确允许访问的设备范围和共享的数据权限。

## 决定

- 应用继续只监听 loopback，不修改 `requireLoopbackHost`，由服务器上的反向代理监听明确的 LAN 地址和端口。
- 代理按实际客户端地址限制可信私有网段，不通过客户端提供的 forwarding header 决定访问权限。
  不监听公网接口，不启用 Tailscale Funnel。
- 无登录共享由操作员明确选择。访问者共用同一知识库、讨论、任务队列和 Codex 额度；本模式不提供独立用户或租户隔离。
- 后台使用专用系统用户，知识库与凭据保留原有私有目录权限。若按进程身份限制 loopback 访问，应单独授权反向代理。
  代理不直接提供用户主目录、数据目录或 Codex 凭据文件。
- 保留 PDF Range 和条件请求，关闭 SSE response buffering，读取超时覆盖应用的 20 秒心跳间隔。
- 在 Linux 上可使用 systemd 托管应用及代理。代理启动等待网络就绪与后台访问规则加载，访问设备无需运行 SSH 转发。
- 浏览器请求 ID 必须兼容非安全上下文：优先使用 `crypto.randomUUID()`，在普通 LAN HTTP 下用
  `crypto.getRandomValues()` 生成 UUID v4。浏览器回归必须覆盖非 localhost 的 HTTP origin，
  包含编辑别名、Primary/Secondary 方向、保存与刷新后的持久化验证。

## 验证与维护

部署时先验证代理配置，再从真实 LAN 客户端验证页面、健康接口、PDF Range 和事件流；
同时确认未授权来源被拒绝、后台仍只监听 loopback，凭据目录仍只向专用用户及管理员开放。
代理配置与防火墙规则应保留可审阅的回退副本。

本决定不改变 Markdown、originals 和 SQLite 的事实源职责，也不建立第二个生产数据根。
访问入口的网络授权与 Codex 的执行沙箱权限分别维护。
