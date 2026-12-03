# 流界 FlowAcross 项目约定

- 产品目标、架构和里程碑分别见 `docs/architecture.md`、`docs/roadmap.md`。架构有变化时同步更新文档，完成里程碑条目时在 roadmap 里勾选。
- `crates/flow-core` 只放纯逻辑，不引入 IO、异步运行时或系统 API；新增逻辑必须带单元测试。时间一律由调用方以毫秒传入，不在 core 里读时钟。
- 系统 API 只出现在 `crates/flow-platform`（按 `cfg(target_os)` 分模块），网络只出现在 `crates/flow-net`。
- 网络上的键码一律用 USB HID Usage（`flow_core::keys::KeyCode`），坐标一律用布局空间逻辑点。
- 任何失败路径都要先释放远端按键、恢复本机输入，再提示用户（见架构文档第 9 节）。
- 面向用户的文案中英双语、都要简洁：Rust 用 `flow_core::i18n::tr` / `flow_core::tr!`，前端用 `app/src/i18n.ts` 的 `t`（见架构文档「界面语言」）。报错要给出原因和处理建议。日志、注释保持中文。
- 提交前：`cargo fmt --all`、`cargo clippy --workspace --all-targets -- -D warnings`、`cargo test --workspace`、`cd app && npm run build` 全部通过；改了 `scripts/` 下的发版脚本时再跑 `node --test "scripts/*.test.mjs"`（CI 也会跑）。
- 对端发来的数据（网络消息、mDNS）不可信：数值要查有限和范围，字符串要截短、去控制字符，数量要封顶；改了依赖或锁文件后运行 `node scripts/generate-third-party-notices.mjs`。
