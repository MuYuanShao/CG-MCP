# 药品只读接入进展及文件清单

## 已实现但尚未完成真实联调

MCP 新增 DrugAccessController（受控配置及绑定）、DrugRemoteQueryController（签名查询适配），V31 技术配置/绑定/查询权限迁移。
前端新增 DrugRemoteManagement.tsx、services/drugRemote.ts，AppLayout 增加主数据药品入口。
SPD-Z 新增 integration/mcp/McpDrugReadRepository.java、McpRequestAuthorization.java、McpDrugReadController.java，以及 V205__mcp_readonly_access.sql。
SPD-Z 文件位于 backend/trace-service/src/main/java/com/zlspd/trace/integration/mcp/，迁移位于该模块 src/main/resources/db/migration/。
工作区 imports/spd-mcp-readonly/ 是同批新增文件的暂存来源，后续修改必须同步并验证，不能误当作另一个运行模块。

## 首期授权协议

本期均为 GET，采用每请求 HMAC-SHA256 签名而非冒用 SPD 用户 JWT。规范串以换行连接：method、raw path+query、clientId、cgTenantId、cgUserId、timestamp（秒）、nonce。
请求头为 x-mcp-client、x-mcp-tenant、x-mcp-user、x-mcp-timestamp、x-mcp-nonce、x-mcp-signature（标准Base64）。
SPD 校验双端服务端绑定、启用客户端/名单、120秒时效、数据库唯一nonce及签名；签名不匹配不得消耗nonce。
绑定撤销后下一次请求即时失效，无委托令牌缓存。后续写能力仍须单独设计，不沿用本次只读协议推定授权。
供应关系按 supplier_drug 中 ACTIVE 且供应商启用/未删除过滤；配送 relation_status 的精细业务口径仍需继续核实，当前不可据此宣称全部授权验收完成。

## 仍需完成

1. 双端重启并通过各自Flyway执行V31/V205；禁止手工建表绕过迁移。
2. 配置双端相同的随机服务密钥，仅保存服务端配置；当前未配置。
3. 在SPD通过正常管理操作创建testMCP测试名单，取得真实ID；当前仅有MCP账号。
4. 配置SPD客户端与外部身份授权、MCP实例与用户绑定，并验证立即撤权。
5. 实际验证分页、详情、字典、无签名、过期、签名篡改、并发重放及跨供应商猜ID。
6. 增加绑定配置页面（目前仅后端配置接口），补充字典真实类型及编码详情。
7. 视觉验证页面，保留测试记录。本次未进行浏览器视觉验收。

## 验证证据

本轮补充：MCP开发前端与HMR、跨域和Playwright地址统一为17173。已核验用户创建的SPD供应商testMCP主键23、编号SUP-018、启用且未删除。MCP用户1003已与实例spd-z-local-drugs及该供应商双端技术绑定。真实登录成功，drugs:read权限有效，授权实例可读。当前运行中的MCP尚未加载新签名密钥，目录返回503；需重启后再验。该供应商有效supplier_drug关系数为0，有数据分页/详情验收尚未具备数据。

- SPD Gradle :trace-service:compileJava 通过。
- MCP Maven 专项 DrugAccessControllerTest 两项通过（白名单拒绝、未知租户用户拒绝）。
- 前端 TypeScript 类型检查和 Vite production build 通过。
- 以上不等于SPD真实接口端到端验收通过。
