# 项目协作约定（供 AI 助手与本仓库开发者共同遵守）

## 验证与发布：默认不做，用户开口才做

**这是硬规则，优先级高于"我觉得应该验证一下"的本能。**

- 改完代码**默认不跑测试、不发布**。只有用户明确说出「跑测试」「npm test」「npm run ci」「发布 / 上线 / 部署到飞牛」这类指令时，才执行对应动作。
- 用户没说 `npm test` 时：不要运行 `npm test`、`npm run ci`，也不要用其他方式跑全量测试套件。
- 用户没说发布时：**不要**执行 `npm run deploy` 或 `npm run deploy:image`，也不要手工 ssh 到 NAS 改代码/重启容器。
- 改完代码可以做的**最小验证**（不需要请示）：`node --check`、模块能否 `import`、前端能否 `npm run build` 通过编译、用 curl 抽查一两个接口。跑完直接汇报，不必等确认。
- 需要全量回归或发布时，先汇报「建议跑测试/发布」，等用户点头再动手。

## 本地优先，禁止拿 Docker 当调试环境

- 功能开发、修 bug、验证交互**全部在本机完成**：`npm run dev`（后端 8080 + 前端 5173）。
- 本地库在仓库 `data/` 下，与 NAS 库完全隔离；本地测试账号需先跑 `bootstrap`（见 README「本地开发」）。
- 用户要求发布时：先本地验证（测试 + 构建 + 关键交互），确认无误再 `npm run deploy`，避免把问题推到线上。

## 代码规范

- 严格遵循 [规范.md](../规范.md)：显式命名、单一职责、DRY、外部输入校验、异步错误处理、优先用既有能力。
- 组件放 `client/src/components/<name>/<name>.vue`，接口封装放 `client/src/api/`，工具放 `client/src/utils/`。

## 文档同步

- 设计、部署方式、坑位与取舍必须落到文档：功能规则写 [docs/架构与数据设计.md](../docs/架构与数据设计.md)，操作步骤写 [README.md](../README.md)，进度写 [打卡平台MVP计划.md](../打卡平台MVP计划.md)。
- 修复隐性陷阱（CSP、层级、uni-app API 差异等）时，把「为什么这样写」记进架构文档，避免以后重犯。

## 部署相关硬约束

- NAS 无法访问 Docker Hub：镜像只在本机构建，`docker save | gzip` → scp → `docker load`（`npm run deploy:image`）。
- 日常发布走 `npm run deploy`：只同步 `server/src`、`server/scripts`、`client/dist`，靠 `docker-compose.override.yml` 只读挂载生效，约 17 秒；依赖变化时脚本会拦下并提示用 `deploy:image`。
- NAS 上的 `data/` 挂载可写，代码目录只读；不要在部署脚本里动 `data/`。
