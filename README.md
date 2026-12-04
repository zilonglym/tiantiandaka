# 天天的小目标工作台

家庭局域网使用的学习与运动打卡平台。当前已交付 **MVP0 技术底座 + MVP1 每日打卡闭环**：登录与孩子隔离、今日工作台、打卡计时、星账本、附件、成长心得、篮球记录、基础图表、自动保存与导入导出。

后续阶段（复习闭环、效率认证等）见 [MVP 计划](./打卡平台MVP计划.md)；架构、数据模型、接口与安全边界见 [架构与数据设计](./docs/架构与数据设计.md)。

## 功能（MVP2）

- **今日**：按日期生成学校作业（语文/数学/英语/科学）、家庭作业（含练字，作文仅周末）、英语清单（早读/英语课/绘本）；支持开始计时、完成打卡、撤销、备注自动保存、附加项增删改。
- **复习（MVP2 新增）**：到期复习清单（记住了 / 有点模糊 / 忘了 / 跳过）、每日抽检（默认 3 题，可在 1-30 之间调）、10 分钟早读资料，以及复习间隔设置。
- **单词也能抽检**：导入/新增英语单词时会自动生成选择题与「中译英」填空题；填空只显示各词首字母，答题时填写剩余字母。填错的单词会进入错题本和艾宾浩斯复习计划；词义改动会同步刷新题目，标为已掌握的单词自动退出抽检。
- **知识点与错题**：知识点（学科/单元/内容/掌握度/首次学习日）与错题的录入、状态流转（未掌握/重做中/已掌握）和抽检题库管理；录入即自动排入复习日历。
- **英语单词与周计划**：单词批量导入、新 3 旧 2 每日抽词、周计划与早读模板（7 天 × 2 套），一键生成本周英语任务；生成时会把每天要背的**具体新词和复习词**写进任务备注（已存在的任务会补写一次，不覆盖手工修改）。
- **单词维护**：单独的维护页（复习 → 管理 → 单词维护，或英语页面「打开单词维护」）。支持搜索、按状态筛选、**只看待修**（释义里只有英文长句这类录错的行）、逐条编辑单词/词性/二级分类/释义/例句/翻译/来源/状态，以及删除；改动会即时同步到抽检题（删词同时删掉它的题）。
- **语文课外培训打卡**：老师内容录入、孩子拍照打卡、按周/按月打卡图表与历史记录。
- **预习计划**：按课本目录结构化录入（学科/年级/教材/单元/课文/步骤），一键生成可打卡的预习任务。
- **星星**：每项家庭作业、英语清单与附加项完成可得星（家庭作业每项 1 星）；星账本只追加，撤销会写入冲回记录，余额可追溯。
- **附件**：每项任务、错题、培训打卡均可上传照片/PDF/TXT（≤15MB），图片可直接预览；附件随导出备份一起打包。
- **统计**：近 7/14/30 天的学校作业总用时、分科用时、家庭作业完成率、星星累计。
- **记录**：每日成长心得（自动保存）、篮球训练记录（时长、进球、教练点评、自我总结）。
- **数据**：按日期范围导出 ZIP（格式版本 2，含 MVP2 全部数据 + 附件）、导入恢复（按记录标识去重，兼容版本 1）、退出登录。
- **家庭管理**：管理员可以生成一次性邀请码、创建孩子档案、管理成员授权及重置密码；成员通过邀请码自助注册。已完成的学校/家庭作业可由管理员补记实际用时。

## 本地开发

要求 Node.js 22+、npm 10+。

```sh
npm ci
npm run dev        # 一条命令同时起后端 8080 与前端 5173，Ctrl+C 一起退出
```

也可以分开起：`npm run dev:server` 与 `npm run dev:client`。访问 Vite 输出的地址（默认 `http://127.0.0.1:5173`），前端 `/api` 请求代理到 `http://127.0.0.1:8080`。

**功能开发与验证一律在本地做**，不要用 `npm run deploy` 把半成品推到 NAS 上试：

- 本地库与 NAS 库完全隔离，本地数据落在仓库下的 `data/`（已在 `.gitignore`），随便造数据、随便删。
- 本地首次运行需要初始化账号：
  ```sh
  APP_BOOTSTRAP_USERNAME=tiantian APP_BOOTSTRAP_PASSWORD='localdev12345' APP_BOOTSTRAP_CHILD_NAME=天天 \
    npm run bootstrap --workspace server
  ```

  将本地初始化账号授予管理员权限：

  ```sh
  APP_ADMIN_USERNAME=tiantian npm run admin:grant --workspace server
  ```
- 本地验证清单：`npm test`（接口/业务）、浏览器里点一遍交互（打卡、计时、附件、复习、抽检、英语、培训、预习、统计、导入导出）、`npm run ci`（构建 + 审计）。
- 只有确认改动完整、测试通过后，才 `npm run deploy` 一次性发布到飞牛 OS。

## Docker / 飞牛 OS 部署

1. 在项目目录复制 `.env.example` 为 `.env`，按需修改主机端口、时区和备份策略。
2. 构建并启动：

   ```sh
   docker compose up -d --build
   ```

3. 首次初始化管理员账号。请勿把密码写入命令行历史；在受控终端中临时设置环境变量后执行，并在创建后清除变量：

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

   将该账号设为管理员：

   ```sh
   docker compose exec -e APP_ADMIN_USERNAME=brother app node server/scripts/grant-admin.js
   ```

   账号名仅接受 3-32 位字母、数字、点、下划线或连字符；密码需 12-128 位。登录后进入「数据与账号 → 家庭成员与权限管理」创建孩子档案、生成邀请码、授权已有成员或重置密码。家庭成员使用邀请码在登录页注册，账号会自动关联邀请码指定的孩子。
4. 浏览器访问 `http://<飞牛OS局域网IP>:<HOST_PORT>`。检查 `http://<IP>:<HOST_PORT>/api/health` 返回健康状态。

持久化目录为 `data/db/`、`data/uploads/`、`data/backups/`，分别映射到容器的 `/data/db`、`/data/uploads`、`/data/backups`。数据库每日按容器时区备份，默认 02:00，保留 14 天。

容器以 `node server/src/index.js` 直接启动，因此 Node 是 PID 1，能在 `docker compose stop/restart` 时收到 SIGTERM 并完成数据库关闭；停止服务请优先使用 `docker compose stop`，不要 `kill -9`。

### 飞牛 OS 实际部署记录

本次已部署到飞牛 OS（NAS `192.168.110.251`）：

- 访问地址：`http://192.168.110.251:8080/`，容器名 `tiantian-goal-workbench`。
- 项目目录：`/vol1/1000/docker/tiantian-goal-workbench`；数据目录 `data/db`、`data/uploads`、`data/backups`。
- NAS 无法直连 Docker Hub，因此镜像在本机构建后用 `docker save` + `scp` 传输，再 `sudo docker load` 导入；启动命令为 `sudo docker compose -f docker-compose.yml -f docker-compose.nas.yml up -d --no-build`。
- 该机上的 `docker-compose.nas.yml` 已重命名为 `docker-compose.override.yml`（Compose 自动合并），并额外挂载 `server/scripts`，因此 `sudo docker compose up -d` 就能直接生效。
- 该机 SSH 已配置为**仅密钥登录**（`/etc/ssh/sshd_config.d/99-key-only.conf`），部署密钥为 `~/.ssh/tiantian_nas`，`zhaoyuan` 已加入 `docker` 组，因此 `npm run deploy` 全程免密、无需 sudo。
- `docker-compose.nas.yml` 把 `server/src`、`server/scripts` 与 `client/dist` 以只读方式挂载进容器，这样日常更新只需同步这两个目录再 `force-recreate`，不必重复传输整包镜像（NAS 上传带宽不稳定时尤其有用）。该文件已纳入仓库；若在 NAS 上重命名为 `docker-compose.override.yml`，普通 `docker compose up -d` 会自动合并挂载，避免忘记加 `-f`。
- 首次启动后需要用 `docker compose exec` 执行 `node server/scripts/bootstrap-account.js` 创建家长账号。
- 对现有部署，在「家庭管理」上线后需通过 `docker compose exec -e APP_ADMIN_USERNAME=your-account app node server/scripts/grant-admin.js` 授予管理员权限（将 `your-account` 替换为实际账号）；仅受信任的服务器操作员可运行此命令。

## 本地 CI/CD

日常开发用两条命令即可，不需要 AI 介入：

```sh
npm run ci       # 依赖检查 + 自动化测试 + H5 构建 + 生产依赖审计（本机实测约 12 秒）
npm run deploy   # 校验 + 构建 + 同步代码 + 重建容器 + 健康检查（本机实测约 17 秒）
```

### 首次配置（只做一次）

1. 在飞牛 OS「系统设置 → SSH」开启 SSH，并允许 `zhaoyuan` 登录。
2. 复制配置模板并填写 NAS 信息：

   ```sh
   cp .env.deploy.example .env.deploy   # 该文件已在 .gitignore 中
   ```

3. 生成部署密钥、安装公钥并把账号加入 docker 组（会各要求输入一次密码）：

   ```sh
   npm run deploy:setup
   ```

   完成后确认 `ssh -i ~/.ssh/tiantian_nas zhaoyuan@<NAS_IP> docker ps` 不需要密码；若仍提示权限不足，重新登录一次 SSH 会话即可让 docker 组生效。出于安全考虑，建议在 SSH 设置里改为「仅密钥登录」。

### 发布原理与速度

- `npm run deploy` **不重建镜像**：只同步 `server/src`、`server/scripts`、`client/dist` 等代码目录，然后 `docker compose up -d --force-recreate`，靠 `docker-compose.override.yml` 的只读挂载生效，所以几十秒就能上线。
- 只同步代码不会动 `data/`（数据库、附件、备份），不会丢数据。
- `npm run deploy` 会把仓库里的 `docker-compose.nas.yml` 写成 NAS 上的 `docker-compose.override.yml`，保证挂载配置与仓库一致。
- 如果 `package-lock.json` 变了（依赖升级），脚本会拒绝发布并提示改用 `npm run deploy:image`：它会本机构建镜像、压缩后传到 NAS、`docker load` 导入再重启，耗时取决于 NAS 上传带宽（本机到飞牛实测约 2 分 45 秒，镜像压缩后 96MB）。`deploy:image` 会顺带同步 `package.json` / `package-lock.json`，保证后续 `npm run deploy` 的依赖哈希校验对得上。
- 回滚：`git checkout` 到上一个提交后重新 `npm run deploy` 即可，因为发布内容就是工作区代码。

## 单词维护

复习 → 管理 → 「单词维护」，或英语页面点「打开单词维护」。页面上：

- 顶部统计：全部 / 未学 / 学习中 / 已掌握 / **释义待修**。
- 「只看待修」只列出看起来录错的行：单词不是英文，或释义里只有英文长句（典型是把例句填进了释义）。
- 每行可「编辑」（单词、词性、二级分类、释义、例句、例句翻译、来源、状态）、一键切状态、删除。词组默认标记为「词组」；保存带乐观锁，别的设备先改过会提示并载入最新值。
- 改动立刻同步到抽检题：改释义/分类 → 题目和选项刷新；标为已掌握 → 题目停用；删词 → 题目一起删掉。
- 分类为二级分类字典；选择题按分类组织释义干扰项，优先保留同大类干扰项并混入其他大类，避免选项长期局限于少数相似释义。

## 批量导入单词的格式

导入支持两种格式，页面上可以切换，服务端也会自动识别（内容以 `[` 或 `{` 开头就按 JSON 处理）。

### 1. JSON 数组（推荐，字段里有逗号也不会拆错）

```json
[
  {
    "word": "apple",
    "pos": "名词",
    "categoryCode": "C01-01",
    "meaning": "苹果",
    "example": "I eat an apple.",
    "exampleTranslation": "我吃一个苹果。"
  },
  { "word": "cherry", "meaning": "樱桃" }
]
```

- 每个字段独立，`example` 里出现多少逗号都不影响解析。
- 也接受 `{ "words": [ ... ] }` 这种带外壳的结构。
- 中文字段名同样可用：`单词` / `释义`（或 `中文释义`）/ `例句` / `例句翻译`（或 `翻译`）。
- 可选字段 `pos`（词性；支持 `词性`，词组默认写为「词组」）和 `categoryCode`（二级分类代码；也支持 `category` / `分类代码` / `分类`）。JSON 可用代码或二级分类名称；文本行请填写二级分类代码。
- `word` 必填且必须是英文单词（字母开头，可含空格、连字符、撇号、缩写点）；不合法的项会被跳过并在页面列出「第 N 项」。
- 可选的每项 `scope`（`school` / `extra`）与 `status`（`new` / `learning` / `mastered`）会覆盖页面上的默认值。

### 2. 文本行（快速粘贴）

每行一个，字段用**半角逗号、全角逗号、顿号、分号或制表符**分隔都行（`，` 和 `,` 混用也没问题）：

```
apple，苹果，名词，C01-01，I eat an apple.，我吃一个苹果。
cherry，樱桃
```

- 完整字段顺序为「单词，释义，词性，二级分类代码，例句，例句翻译」；例句和翻译可省略，词性/分类不填时可留空。只给单词和释义的旧格式仍兼容。
- 第 1 段必须是英文单词，否则整行会被忽略并列出「第 N 行没看懂」。
- 例句里含半角逗号时，结尾连续的**中文段落**会被自动识别为例句翻译，中间部分拼回例句——**但字段内容本身含逗号时存在歧义，这种情况请改用 JSON 格式**。
- 导入后不会重复：同一个单词第二次导入会被跳过。
- 分类字典初始化只导入 Excel 中的分类代码与分类名称，不导入示例词；Excel 示例词仅用于人工参考。

历史上如果已经导入了格式不正常的行，可以用维护脚本先预览再清理：

```sh
npm run words:check --workspace server           # 只列出来
npm run words:fix --workspace server             # 真正删除
```

## 附件上传入口

作业照片、作文、试卷 PDF 等附件挂在「某个任务」下面，入口在两处：

1. **今日工作台**：每个任务卡片右侧的 **「📎 附件」** 按钮 → 底部弹出面板 → **「上传照片或文件」**。面板里可预览、删除已传文件，按钮数字是当前任务已有附件数。
2. **数据** tab：**「选择 ZIP 文件导入」** 用于整包恢复数据（不是单个附件）。

单个文件上限 15MB，允许 JPG / PNG / WebP / GIF / HEIC / PDF / TXT。浏览器里选择文件时按这套扩展名过滤。

## 性能与资源占用

局域网弱 Wi-Fi 下最慢的环节是首屏静态资源下载，服务端接口本身一直是毫秒级。

| 指标 | 实测（飞牛 jinyuan-1-1T，2 核 / 3.8GB） |
| --- | --- |
| 登录 `POST /api/auth/login`（含 scrypt） | 82-130 ms |
| 首页 `GET /api/children/:id/workspace` | 7-250 ms（冷/热） |
| 打卡 `POST .../tasks/:id/check` | 5-7 ms |
| 首屏静态资源（未压缩） | 262 KB |
| 首屏静态资源（gzip 传输） | 82 KB |
| 首屏可交互（400 kbps 弱网模拟，未压缩 → gzip） | 5.6 s → **2.7 s** |
| 容器内存 | 约 40-90 MB（Node 常驻 ~40MB，V8 堆仅占 3.6MB） |

对应实现要点：

- `compression` 中间件对超过 1KB 的文本响应做 gzip（JS/CSS/JSON），服务端 2 核压缩一次约 10ms。
- `/assets/*` 是 Vite 带内容哈希的文件，响应头设为 `Cache-Control: public, max-age=31536000, immutable`，二次打开直接走本地缓存；`index.html` 保持 `max-age=0` + ETag，保证发版后能拿到新哈希。
- 首页只在实际有任务在计时的时候才每秒刷新一次，避免 12 张卡片空转重渲染。
- 请求日志新增 `ip` 字段，并对超过 500ms 的请求打 `slow: true`，方便排查是谁慢在哪一步。
- 内存最低也要留 ~200MB 余量：导入接口用内存缓冲（单次最大 100MB ZIP），附件单文件上限 15MB。

## 修改密码

密码规则为 12-128 位，重置会同时让该账号的所有登录会话失效，且只写一条 `user.password_reset` 审计记录（不记录明文）。

```sh
# 改 NAS 上运行中的账号（推荐）
ssh -i ~/.ssh/tiantian_nas zhaoyuan@<NAS_IP> \
  "cd /vol1/1000/docker/tiantian-goal-workbench && docker compose exec -T \
     -e APP_RESET_USERNAME=tiantian \
     -e APP_RESET_PASSWORD='新的12位以上密码' \
     app node server/scripts/reset-password.js"

# 改本地开发库（默认 <repo>/data/db/app.sqlite，不影响 NAS）
APP_RESET_USERNAME=tiantian APP_RESET_PASSWORD='新的12位以上密码' npm run reset-password --workspace server
```

脚本默认数据库路径：容器内是 `/data/db/app.sqlite`（由 `APP_DATABASE_PATH` 注入），本地是仓库下的 `data/db/app.sqlite`；也可以用 `APP_DATABASE_PATH` 显式指定。输出里会带上实际使用的数据库路径，避免改错环境。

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

`npm test` 当前 38 项用例全部通过（鉴权、隔离、任务生成、计时、星账本撤销、版本冲突、附件、统计、多设备可见、导入导出、gzip 与静态资源缓存策略，以及 MVP2 的复习排程、抽检回流、英语周计划、培训统计、预习生成与 v2 备份往返）。局域网 HTTP 部署要点：helmet 默认的 CSP 会带上 `upgrade-insecure-requests`，在非 localhost 的 http 源上会把静态资源强制升级到 https 导致白屏；本项目已显式关闭该指令，`img-src` 额外放行 `blob:` 以支持附件预览。每个页面也必须在 `pages.json` 配置 `navigationBarTitleText`，否则 uni-app H5 在 SPA 路由后会把窗口标题写成 `undefined`。

当前生产依赖审计无已知告警。完整 `npm audit` 仍会报告 uni-app 编译与测试依赖中的告警；它们作为开发依赖不会进入 Docker 运行镜像（镜像构建完成后执行 `npm prune --omit=dev`）。升级 uni-app 工具链时仍需重新构建并复核。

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
