# 管理员医院维护目录只读接入（M-DIR-18 / A23）

更新：2026-11-25，Asia/Shanghai。范围为MCP与SPD-Z；不涉及SPD-PR。

## 行为与权限

管理员在原药品目录页查看当前租户已启用接入医院的正式药品，来源仍为`HOSPITAL`，包括其他供应商、未建立供货关系及停用药品；软删除品规不展示。列表、计数、分页、扩展筛选、详情和编码映射使用相同管理范围。湖南来源仍沿用原公开目录发布逻辑，不复制院内数据。

MCP每次从数据库复核有效账号、`admin`角色、`drugs:read`、`integration:manage`；SPD-Z还需对同一客户端、MCP租户及用户单独授权。管理员不绑定或借用供应商身份；绑定供应商的原实例、申报、合同、库存和履约接口继续原范围。普通供应商不因请求参数或伪造header获得管理查询。

管理员记录返回`catalogReadOnly=true`，不返回待审`pendingChanges`或其他供应商的合同准入结论，页面标注“管理查看”、禁用编辑，不推断可采购。汇总响应增加`hospitalScope=ADMIN|SUPPLIER`；页面查询缓存仍按登录主体隔离。查询或导出期间管理身份变化时丢弃已准备的数据。

导出独立要求MCP有效`drugs:export`与SPD-Z管理授权`can_export=1`，不因可看全量而自动开放。2026-11-25本机`root`未配置MCP导出权限，保留403，SPD-Z对应`can_export=0`。

## SPD-Z接口

### 专用签名读取

前缀：`/api/v1/integration/mcp/catalog-admin/drugs`。

| 方法/路径 | 用途 |
|---|---|
| GET 前缀 | 正式目录；保留原分页、关键字、剂型、分类及扩展筛选协议 |
| GET `/{id}` | 正式完整详情 |
| GET `/{id}/code-mappings` | 编码映射，包含相同存在性检查及原200条上限 |
| GET `/export/selected?ids=...` | 1～100个唯一有效ID；另检查导出授权；任一删除或失效则整体失败 |

HMAC-SHA256使用原可信客户端密钥环境配置，Base64编码。header：`x-mcp-client/tenant/user/timestamp/nonce/signature`，不含供应商ID。签名原文逐项以换行连接：

```text
MCP-CATALOG-ADMIN-V1
GET
完整原始路径及查询串
客户端ID
MCP租户ID
MCP用户ID
秒级时间戳
一次性nonce
```

服务器限制时间偏差120秒；nonce沿用数据库唯一占用，不能重放。独立签名域阻止供应商签名跨用；只提供GET目录接口，不接受用此签名写业务。授权失败统一403，服务端日志仅记录失败阶段和异常类型，不记录密钥、签名或令牌。新旧授权表可能有不同collation，查询对两个唯一键绑定同一个客户端参数，避免跨表字符串比较异常。

### 院方管理配置

`GET/PUT /api/v1/system/mcp-catalog-admins`要求院方有效身份及`SYS/FULL`，PUT记录原系统审计。读取接口可回查配置，写入仅允许已启用可信客户端。

```json
{"clientId":"可信客户端ID","tenantId":1,"userId":1002,"enabled":true,"canExport":false}
```

示例数字只演示字段，实际身份必须核实，禁止按用户名猜ID。新增账号要单独授权；不自动授权所有未来管理员。普通供应商授权表`mcp_external_subject`及MCP供应商绑定表均不改写。

Flyway V225新增`mcp_catalog_admin_binding`，主键为客户端/租户/用户；`enabled`、`can_export`默认关闭，无账号种子或药品回填。本机`zlspd`已从224迁移225，沿用既有Flyway配置，未改旧迁移或repair。已通过正常院方API配置`cg-mcp-local / tenant=1 / root(id=1002)`管理读取。

## 本机验收与加载状态

- 双端真实API：root医院正式目录54条，与院方未删除药品数量一致；testMCP仍9条，与旧版一致。他企/未供货详情、编码、搜索和越权导出被普通供应商拒绝；管理员未获得合同、库存或编辑资料。院方撤权立即拒绝，恢复后可读。
- 真实浏览器：两个独立会话实际登录、展开更多筛选、选择医院维护、查询、回查详情；root显示54条并禁用全部编辑，testMCP显示9条，无页面脚本异常。
- 隔离MySQL回归覆盖10项，包含未供货/停用/删除、两供应商、分页/计数/筛选/编码、独立导出、撤权、篡改/跨租户/跨用户/重放、不同collation。测试SQL在SPD-Z `src/test/resources/sql/admin-catalog-isolation.sql`，测试类用`@Sql`声明来源；显式配置`CATALOG_TEST_URL`的唯一临时库时才运行，测试库已清理。
- MCP目录/签名/导出回归30项、前端目录14项测试、完整TypeScript检查和生产构建通过。加SPD10项，共54项针对性回归。构建仅保留既有大包提示。

证据：[真实API](../output/admin-catalog-live-evidence-20261125.json)、[浏览器](../output/admin-catalog-browser-evidence-20261125.json)、[管理员截图](../output/admin-catalog-administrator-20261125.png)、[供应商截图](../output/admin-catalog-supplier-20261125.png)、[进程清理](../output/admin-catalog-live-cleanup-20261125.json)。

临时28080/18081/18173及转发端口已释放，用户8080/8082/18080/5173/17173原PID未改变。代码已写入两个项目，MCP正常编译通过；日常SPD-Z `trace-service`与MCP后端需手动编译重启，然后刷新前端。临时验收通过不等于原进程已加载新代码；独立医院上线仍另行验证。
