# SPD MCP UI 部署说明

## 概览

本仓库可以运行一套最小可部署栈：

- `frontend`：Vite 构建产物由 Nginx 提供服务，访问地址为 `http://localhost:8088`，并在容器启动时生成运行时配置
- `spd-api`：Spring Boot 生产 API，容器端口为 `8080`
- `mysql`：MySQL 8.0，应用启动时由 Flyway 初始化和迁移数据库

前端会在运行时读取 `/env.js`，随后调用 `/api/*`；Nginx 会将这些请求代理到 `spd-api`。

## 前置条件

- Docker Engine 和 Docker Compose v2
- 本地开发前端需要 Node.js 22 和 npm；本地开发后端需要 JDK 17 和 Maven 3.9+

## 环境变量

根据示例文件创建 `.env`：

```bash
copy .env.example .env
```

部署前请替换所有占位密码。

必填变量：

| 变量 | 用途 |
| --- | --- |
| `VITE_API_BASE_URL` | 前端 API 基础地址。同源 Nginx 部署使用 `/api`；本地直连 API 可使用 `http://localhost:8080/api`。 |
| `CORS_ORIGIN` | API 被跨域调用时允许的浏览器来源。 |
| `MYSQL_DATABASE` | MySQL 数据库名称。 |
| `MYSQL_USER` | 应用数据库用户。 |
| `MYSQL_PASSWORD` | 应用数据库密码。 |
| `MYSQL_ROOT_PASSWORD` | MySQL root 密码。 |
| `MYSQL_PORT` | 映射到 MySQL 容器 `3306` 端口的宿主机端口。 |
| `SPRING_PROFILES_ACTIVE` | Spring Boot 运行环境，部署默认使用 `prod`。 |
| `SPRING_DATASOURCE_URL` | Spring Boot 本地直连 MySQL 时使用的 JDBC 地址。Compose 内部会自动指向 `mysql:3306`。 |
| `SPRING_DATASOURCE_USERNAME` | Spring Boot 数据库用户名，通常与 `MYSQL_USER` 保持一致。 |
| `SPRING_DATASOURCE_PASSWORD` | Spring Boot 数据库密码，通常与 `MYSQL_PASSWORD` 保持一致。 |
| `SPRING_FLYWAY_ENABLED` | 是否启用 Flyway 数据库迁移，默认 `true`。 |

## 使用 Docker Compose 启动

已有证照附件的部署，请先按下方步骤迁移附件，再执行升级命令。

```bash
docker compose --env-file .env up --build -d
```

前端镜像与环境变量解耦。容器启动时，`docker/nginx/99-runtime-env.sh` 会写入：

```text
/usr/share/nginx/html/env.js
```

其中包含 `window.__APP_CONFIG__.VITE_API_BASE_URL`。修改 `VITE_API_BASE_URL` 后只需要重建前端容器，不需要重新构建镜像：

```bash
docker compose --env-file .env up -d --force-recreate frontend
```

账号绑定续期需要同时更新前后端。升级前已登录的浏览器标签页首次续期时会提示重新登录。

服务地址：

- 前端：`http://localhost:8088`
- API 健康检查：`http://localhost:8088/api/health`
- MySQL 宿主机端口：`localhost:${MYSQL_PORT}`

查看服务状态：

```bash
docker compose ps
docker compose logs -f mysql spd-api frontend
```

### 迁移已有证照附件

证照附件保存在 `spd_license_uploads` 卷，默认挂载到 `/api/uploads/licenses`。如需自定义路径，请在 `.env` 中设置 `APP_LICENSE_UPLOAD_DIR` 为容器内绝对路径，该路径同时用于文件写入和卷挂载。此前通过后端环境文件指定其他上传路径的部署，备份时请使用旧容器实际的文件目录。

首次升级仍使用容器本地附件目录的部署时，先暂停后端写入并备份目录，再用同一个 Compose 项目把备份导入新卷。以下为默认路径的 PowerShell 命令，每一步成功后再继续执行。

```powershell
docker compose --env-file .env stop spd-api
$licenseBackup = (New-Item -ItemType Directory -Path "license-backup-$(Get-Date -Format yyyyMMdd-HHmmss)").FullName
docker cp "spd-api:/api/uploads/licenses/." "$licenseBackup"
docker compose --env-file .env run --rm --no-deps --volume "${licenseBackup}:/migration:ro" --entrypoint sh spd-api -ec 'cp -an /migration/. "$APP_LICENSE_UPLOAD_DIR"/; cd /migration; find . -type f -exec sha256sum {} \; | (cd "$APP_LICENSE_UPLOAD_DIR"; sha256sum -c)'
docker compose --env-file .env up --build -d
```

保留备份，升级后从证照页面打开已有草稿，确认附件能预览。全新部署直接启动即可。

### HX 耗材目录

在部署用的 `.env` 中填写 `.env.example` 列出的 `HX_MATERIAL_*` 变量。Compose 仅将它们传给 `spd-api`。若此前将这些变量写在 `.env.drug-backend`，请把它们移到 `.env`。配置更新后重建 `spd-api` 容器。

## 容器连接 SPD 药品服务

药品接入的启动顺序、双端绑定和复跑命令见 [SPD-Z 与 MCP 药品接入部署交接](docs/testing/drug-deployment-handoff.md)。

在 `.env` 中把 `APP_DRUG_REMOTE_ALLOWED_BASES` 设为 MCP 容器实际可达的 SPD 基础地址。Docker Desktop 上，宿主机 SPD 监听 8080 时可使用 `http://host.docker.internal:8080`。多个可信地址用逗号分隔。

后端在保存医院配置和每次发送药品请求前均校验白名单。部署变更生效后，已保存但被移出白名单的地址也会返回 `DRUG_API_URL_NOT_ALLOWED`。

在仅后端使用的 `.env.drug-backend` 中设置医院药品配置指定的密钥变量，例如 `SPD_DRUG_LOCAL_SECRET`。变量值应与 SPD 对应客户端配置一致。通过 `SPD_DRUG_BACKEND_ENV_FILE` 可以选择其他文件，建议将自定义密钥文件放在构建目录之外。该文件可省略，以便继续使用未启用药品接入的 Compose 部署。

部署配置生效后，在药品接入管理中将该医院的药品 API 基础地址设为同一个白名单地址，填写密钥变量名，并为需要接入的用户配置供应商绑定。先用测试账号核实授权目录和能力，再开放给对应用户。

## 数据库初始化

生产数据库结构由 Spring Boot 启动时通过 Flyway 管理，迁移脚本位于：

```text
server/src/main/resources/db/migration
```

首次启动 `spd-api` 时，Flyway 会执行：

```text
server/src/main/resources/db/migration/V1__init_spd_schema.sql
```

该脚本会创建 SPD 生产业务骨架表，并写入用于租户、用户、角色、医院、商品、采购计划、采购订单、配送单、发货单和退货验证的种子数据。

`database/init/01_schema.sql` 保留为历史兼容脚本；当前 Compose 不再挂载该目录，生产演进以 Flyway 迁移为准。

如果需要从零重建数据库：

```bash
docker compose down -v
docker compose --env-file .env up --build -d
```

`down -v` 会删除 MySQL 数据卷和证照附件卷。仅在可以接受清空本地数据和附件时使用。

## API 契约

当前最小 API 端点：

- `GET /api/health`：验证 API 进程和 MySQL 连接状态。
- `GET /api/refunds`：从 MySQL 读取退货单。
- `POST /api/refunds/{id}/approve`：退货审核通过，仅允许 `待审核 -> 已审核`。
- `POST /api/refunds/{id}/reject`：退货驳回，仅允许 `待审核 -> 已驳回`。
- `POST /api/refunds/{id}/outbound`：退货出库，仅允许 `已审核 -> 退货中`。
- `POST /api/refunds/{id}/complete`：退货完成，仅允许 `退货中 -> 已完成`。
- `GET /api/purchase-plans`：采购计划列表。
- `GET /api/purchase-orders`：采购订单列表。
- `GET /api/delivery-orders`：配送单列表。
- `GET /api/shipment-orders`：发货单列表。
- `GET /api/permissions/me/actions`：当前用户可执行业务动作。
- `POST /api/operation-logs`：保存前端成功操作日志到 MySQL。

后续后端模块应继续保留 `/api` 前缀，以确保当前 Nginx 代理和运行时配置 `VITE_API_BASE_URL=/api` 仍然有效。统一响应格式为：

```json
{
  "code": "SUCCESS",
  "message": "操作成功",
  "data": {}
}
```

## 本地开发

仅启动前端：

MCP 前端固定使用 `http://localhost:17173`，与 SPD 前端 `7173` 区分。修改配置后重启 Vite。

```bash
npm install
npm run dev
```

构建：

```bash
npm run build
```

E2E 测试：

```bash
npm run test:e2e
```

当前 E2E 套件会启动 Vite，并基于本地 mock 状态验证前端流程。随着更多接口落地，应补充 API/MySQL 集成测试。

后端本地默认端口为 `18080`，为 SPD-Z 保留 `8080`。Vite 开发代理默认转发到 `http://localhost:18080`；修改后需重启前端和本地后端。Docker 内部 API 仍使用 `8080`。

后端本地启动：

```bash
cd server
mvn spring-boot:run
```

后端打包：

```bash
cd server
mvn clean package
```

## 健康检查

Compose 包含以下健康检查：

- MySQL：`mysqladmin ping`
- API：`GET /api/health`
- 前端：`GET /`

前端会在 `spd-api` 健康后启动；`spd-api` 会在 MySQL 健康后启动。

## 证照送审验收

- 重启 MCP 后端后确认 Flyway 已执行 `V60__license_submission_workflow.sql`，再刷新前端。证照任务由 MCP 后端发送和回查，浏览器关闭后任务仍会继续。
- 用具有药品读取和申报权限的联调账号，先验证「尽快发送」，再安排一条未来的北京时间任务。到点前为「待发送」，收到 SPD 回执后为「待院方审核」。
- 在 SPD 药品系统处理两条联调申请，分别批准和驳回。确认批准结果回传，驳回原因在 MCP 持续显示。回滚成功后，待处理提醒消失，提交记录保留「已回滚」状态和驳回原因。
- 附件预览失败时先检查 SPD 服务和其 MinIO，再按证照提交记录的申报号核对两端。可在 MCP 后端日志中用申报号定位已回传的批准或驳回结果。

## 生产注意事项

- 合同附件单文件上限为10MiB。Nginx `/api/` 请求体与 Spring multipart 总请求上限均为12MiB，为文件以外的表单字段和头部预留空间；Spring 单文件上限仍为10MiB。若前方还有网关，请同步设置请求体限制。修改后需重建并重新部署前端 Nginx 和后端；本地直启只需重启 MCP 后端。
- 在 `.env` 中使用强度高且唯一的数据库密码。
- 不要提交 `.env`。
- 当前端和 API 通过同一个 Nginx 来源提供服务时，保持 `VITE_API_BASE_URL=/api`。
- 如果 API 部署在其他域名，请将 `VITE_API_BASE_URL` 设置为对应来源，并在后端用明确的 `CORS_ORIGIN` 配置跨域；携带凭据时不要使用通配来源。
- `/env.js` 使用 `Cache-Control: no-store` 提供服务，避免运行时环境变更被浏览器缓存固定。
- 当前后端已切换为 Spring Boot + MySQL 生产骨架。后续应继续补齐 JWT 鉴权、接口级权限校验、审计日志写入、分页查询、乐观锁和集成测试。
