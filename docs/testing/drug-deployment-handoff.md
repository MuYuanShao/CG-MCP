# SPD-Z 与 MCP 药品接入部署交接

## 本机端口和启动顺序

| 组件 | 本机验收地址 | 说明 |
| --- | --- | --- |
| SPD-Z MySQL | `127.0.0.1:3306` | SPD-Z 自己的数据源 |
| MCP MySQL | `127.0.0.1:3307` | Docker 的 `spd-mysql` 映射到容器内 `3306` |
| SPD-Z 用户服务 | `http://127.0.0.1:8082` | 院方登录 |
| SPD-Z trace-service | `http://127.0.0.1:8080` | 药品查询、申请与审批 |
| MCP 后端 | `http://127.0.0.1:18080` | 本机进程 |
| MCP 前端 | `http://127.0.0.1:17173` | Vite 通过 `/api` 转发到 MCP 后端 |

1. 启动两边数据库和 SPD-Z 环境所需的依赖。MCP 仓库仅启动数据库可用 `docker compose up -d mysql`。本机验收使用独立运行的 MCP 前后端。
2. 按 SPD-Z 的目标环境配置启动 user-service 和 trace-service。本机可从 IDEA 启动 `UserServiceApplication` 和 `TraceServiceApplication`。等待 trace-service 的 Flyway 迁移成功。
3. 在 MCP 根目录配置好 `.env`，执行 `./start-backend.ps1`。使用 IDEA 启动 `SpdMcpApiApplication` 时，将同一组后端配置注入 IDEA 启动环境。确认 MCP 已完成 Flyway 迁移。
4. 在 MCP 根目录执行 `npm run dev`。本机演示从 MCP 前端进入药品目录，院方审批使用 SPD-Z 界面。

## 必配项

- MCP 本机后端的 `SPRING_DATASOURCE_URL`、`SPRING_DATASOURCE_USERNAME`、`SPRING_DATASOURCE_PASSWORD` 指向 MCP 数据库。后端配置 `APP_API_KEY`、`APP_AUTH_TOKEN_SECRET` 和药品签名密钥。Vite 的 `VITE_DEV_API_PROXY_TARGET` 指向 MCP 后端，开发代理注入的 API Key 与 MCP 一致。
- 两边通过 Flyway 启动迁移。MCP 药品相关版本为 V31–V36，SPD-Z 为 V205–V210。在两库各自的 `flyway_schema_history` 核对相关版本的 `success` 为 1。源文件在各后端运行模块的 `src/main/resources/db/migration`。
- 在 SPD-Z 配置启用的 `mcp_external_client`，记录 `client_id` 和密钥变量名 `secret_env`。在 `mcp_external_subject` 登记同一客户端下的 MCP 租户 ID、用户 ID 和 SPD-Z 供应商名单 ID，按需启用提交、合同上传和导出。签名密钥由双方后端加载，变量值一致。
- 在 MCP「药品接入配置与用户绑定」中选择医院实例，填入可达的 SPD-Z 基础地址、客户端编号和 MCP 进程中的密钥变量名。地址应在 `APP_DRUG_REMOTE_ALLOWED_BASES` 中。把测试用户绑定到同一个 SPD-Z 供应商名单 ID，并赋予 `drugs:read`。为测试供应商准备至少一条启用的非临床品规及有效供应关系。
- 若 MCP 前后端使用 Compose，Docker Desktop 中的 MCP 容器通过 `http://host.docker.internal:8080` 访问宿主机 SPD-Z。医院接入配置和地址白名单使用同一基础地址。药品密钥放在后端专用的 `.env.drug-backend`，容器内 MCP API 端口为 8080，MCP 容器前端对外端口为 8088。详见 [MCP 部署文档](../../DEPLOY.md)。

## 最小验收

在 MCP 工作区执行，参数依次为医院实例 ID、可访问的非临床品规 ID、可选的未授权非临床品规 ID。省略第二个参数时，脚本使用授权目录第一条记录。传入第三个参数时，脚本也检查该品规的详情和编码均返回 404。脚本仅创建并注销自己的登录会话。

```powershell
node tests/integration/drug_deployment_smoke.mjs spd-z-local-drugs 49 53
```

默认使用本机 MCP API 以及 `.env` 中的 `APP_API_KEY` 和 `MCP_TEST_PASSWORD`。其他测试环境可用进程变量 `MCP_SMOKE_BASE`、`MCP_SMOKE_USER`、`MCP_SMOKE_PASSWORD` 和 `APP_API_KEY` 指定目标与测试凭证。

1. 冒烟脚本应验证登录、可见医院、双端只读能力、目录、详情、编码映射和字典。
2. 浏览器进入「药品目录」选医院，查找同一品规，打开详情并展开目录字典。
3. 使用专用非临床样本，临时停用其测试供应关系。在原浏览器会话刷新目录，样本应移除，原详情应返回 404。按测试前的状态恢复关系，再复查目录。
4. 登录失败若返回 `API_KEY_INVALID`，核对代理与 MCP 的 API Key。若目录返回 403，核对 MCP 权限和双端身份绑定。若返回 `DRUG_API_URL_NOT_ALLOWED` 或 `DRUG_SECRET_MISSING`，核对后端地址白名单和密钥变量名。

## 本轮验证范围

本机两套数据库中，MCP V31–V36 和 SPD-Z V205–V210 均已成功应用。实例 `spd-z-local-drugs` 的客户端、租户和测试用户绑定一致，MCP 用户 1003 对应 SPD-Z 供应商 23。Compose 配置校验通过，本机运行验收使用 Vite 和独立 MCP 后端进程。通用冒烟脚本和本机 20 项接口回归通过。真实浏览器撤权复验使用临时非临床供应关系，撤权后目录与详情权限同步更新，临时关系已清理。

独立第二医院数据库的隔离及另一环境的首次部署待目标环境验证。

## MCP 容器复跑

本机 Docker Desktop 验收使用源仓库的两个 Dockerfile，并将验收镜像单独打标签。脚本使用随机 Compose 项目、新 MySQL 卷和回环端口 `18088`。原有 MySQL 仅用于读取已有 `testMCP` 测试账号的密码散列，临时数据库只准备只读测试身份和医院绑定。

```powershell
docker build --pull=false -t cg-mcp-api:drug-deploy-acceptance server
docker build --pull=false -t cg-mcp-ui:drug-deploy-acceptance .
node tests/integration/drug_compose_isolated.mjs
```

脚本检查新库 Flyway、容器健康状态、Nginx 转发和浏览器登录，并通过 `host.docker.internal:8080` 验证 SPD-Z 的真实目录、详情、字典和访问边界。结束后按独立项目清理容器、网络和数据卷。

前端 Docker 构建阶段给 Go 工具设置了 `GOMAXPROCS` 和 `GOMEMLIMIT` 默认值，可通过构建参数覆盖。Nginx 的 CSP 响应头使用单行格式，兼容 Compose 前端健康检查使用的 HTTP 客户端。

2026-11-12 复跑通过。三个隔离服务均健康，空库完成 Flyway 迁移。浏览器经 Nginx 登录，使用同源 `/api` 读取 SPD-Z 的真实目录、详情、字典和编码映射，未授权品规 53 返回 404。验收项目、网络和数据卷已清理。

首次运行中 Docker Desktop 的 WSL 引擎中断。重启 Docker Desktop 后，按项目标签清理了遗留验收资源，并给隔离服务设置 CPU 和内存上限，随后完整验收通过。原 `spd-mysql` 恢复健康，原本机入口冒烟复验通过。
