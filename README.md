# 天天的小目标工作台

家庭局域网使用的学习与运动打卡平台。当前已交付 **MVP0 技术底座 + MVP1 每日打卡闭环**：登录与孩子隔离、今日工作台、打卡计时、星账本、附件、成长心得、篮球记录、基础图表、自动保存与导入导出。

后续阶段（复习闭环、效率认证等）见 [MVP 计划](./打卡平台MVP计划.md)；架构、数据模型、接口与安全边界见 [架构与数据设计](./docs/架构与数据设计.md)。

## 功能（MVP1）

- **今日**：按日期生成学校作业（语文/数学/英语/科学）、家庭作业（含练字，作文仅周末）、英语清单（早读/英语课/绘本）；支持开始计时、完成打卡、撤销、备注自动保存、附加项增删改。
- **星星**：英语清单与附加项完成即得星；星账本只追加，撤销会写入冲回记录，余额可追溯。
- **附件**：每项任务可上传照片/PDF/TXT（≤15MB），图片可直接预览；附件随导出备份一起打包。
- **统计**：近 7/14/30 天的学校作业总用时、分科用时、家庭作业完成率、星星累计。
- **记录**：每日成长心得（自动保存）、篮球训练记录（时长、进球、教练点评、自我总结）。
- **数据**：按日期范围导出 ZIP（JSON + 附件）、导入恢复（按记录标识去重）、退出登录。

## 本地开发

要求 Node.js 22+、npm 10+。

```sh
npm ci
npm run dev:server
```

另开终端启动 uni-app H5 开发服务器：

```sh
npm run dev:client
```

访问 Vite 输出的地址（默认 `http://localhost:5173`）。前端 `/api` 请求会代理到 `http://localhost:8080`。

## Docker / 飞牛 OS 部署

1. 在项目目录复制 `.env.example` 为 `.env`，按需修改主机端口、时区和备份策略。
2. 构建并启动：

   ```sh
   docker compose up -d --build
   ```

3. 首次初始化账号。每个账号创建时绑定一个孩子；哥哥和弟弟使用不同账号，权限由服务端关联表隔离。请勿把密码写入命令行历史；在受控终端中临时设置环境变量后执行，并在创建后清除变量：

   ```sh
   printf "初始化密码："
   read -s APP_BOOTSTRAP_PASSWORD
   printf '\n'
   export APP_BOOTSTRAP_PASSWORD
   docker compose exec \
     -e APP_BOOTSTRAP_USERNAME=brother \
     -e APP_BOOTSTRAP_PASSWORD \
     -e APP_BOOTSTRAP_CHILD_NAME=哥哥 \
     app node server/scripts/bootstrap-account.js
   unset APP_BOOTSTRAP_PASSWORD
   ```

   账号名仅接受 3-32 位字母、数字、点、下划线或连字符；密码需 12-128 位。为另一名孩子重复执行并使用不同账号名。
4. 浏览器访问 `http://<飞牛OS局域网IP>:<HOST_PORT>`。检查 `http://<IP>:<HOST_PORT>/api/health` 返回健康状态。

持久化目录为 `data/db/`、`data/uploads/`、`data/backups/`，分别映射到容器的 `/data/db`、`/data/uploads`、`/data/backups`。数据库每日按容器时区备份，默认 02:00，保留 14 天。

容器以 `node server/src/index.js` 直接启动，因此 Node 是 PID 1，能在 `docker compose stop/restart` 时收到 SIGTERM 并完成数据库关闭；停止服务请优先使用 `docker compose stop`，不要 `kill -9`。

## 账号与备份

- 创建账号时必须同时创建其首个孩子档案。系统不提供公开注册或密码找回。
- 账号权限按 `user_children` 关系查询；请求中的孩子 ID 不能覆盖授权关系。未来新增的业务表必须携带 `child_id`，读写时同时校验用户关联。
- 健康检查、数据库迁移、密码哈希、会话过期、HTTP 请求日志和登录限流均由服务端负责。
- 备份目录内每个时间戳子目录包含一致性 SQLite 快照 `app.sqlite` 和附件目录 `uploads/`。恢复流程：停止应用、将完整快照中的数据库和附件目录恢复到对应宿主机卷、再启动应用。不要从运行中的 SQLite 文件只复制 `.sqlite` 主文件。
- 备份不是异地容灾；请另行将 `data/backups/` 定期复制到另一块存储，并定期演练恢复。

## 验证

```sh
npm test
npm run build
npm audit --omit=dev
```

`npm test` 当前 22 项用例全部通过（鉴权、隔离、任务生成、计时、星账本撤销、版本冲突、附件、统计、多设备可见、导入导出）。当前生产依赖审计无已知告警。完整 `npm audit` 仍会报告 uni-app 编译与测试依赖中的告警；它们作为开发依赖不会进入 Docker 运行镜像（镜像构建完成后执行 `npm prune --omit=dev`）。升级 uni-app 工具链时仍需重新构建并复核。

### 已验证的容器流程

在 Docker Desktop（Engine 20.10.22 / Compose v2.15.1）上完成：

1. `docker compose build` 多阶段构建成功，运行镜像 246MB（编译工具链不进入运行层），镜像内生产依赖审计为 0 项；
2. `docker compose up -d` 后 `/api/health` 返回 200、`/` 返回 H5 页面，容器健康状态为 `healthy`；
3. 初始化哥哥、弟弟两个账号后，各自登录只能看到自己的孩子，错误密码返回 401；
4. MVP1 工作台：容器内生成 12 个周一任务，打卡早读后星余额为 1，统计与运动记录接口正常；
5. 附件在容器内上传成功，导出 ZIP 内含 `attachments/` 下的原文件；
6. `docker compose restart` 后任务状态、星星、附件、运动记录全部保留；
7. 把导出的 ZIP 导入**全新容器**：12 个任务、1 条打卡、1 颗星、1 条运动、1 个附件全部还原；
8. 重启日志出现 `server_stopping`，确认 SIGTERM 优雅关闭生效。
