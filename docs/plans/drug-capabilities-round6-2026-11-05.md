# 第六轮：双端授权能力驱动页面

对应原逐步设计第13项。原页面写入口仅依赖MCP本地权限，SPD关闭资料提交、合同上传或导出后仍可能显示相应入口。本轮加入实时能力查询及双端交集，不开放新业务能力。

## 已完成实现

先生成docs/api/drug-capabilities-openapi.yaml，修改SPD前已告知用户。

SPD GET /api/v1/integration/mcp/drugs/capabilities使用既有只读签名，按当前启用客户端/用户/供应商绑定读取enabled、can_submit、can_upload_contract、can_export，返回read、submit、contractUpload、export四个布尔值，no-store。不返回密钥、其他用户名单或业务资料。

MCP GET /api/spd-instances/{instanceId}/drug-capabilities使用既有实例绑定及签名路径，严格验证四个布尔字段，与当前用户drugs:read、drugs:submit、drugs:contracts:upload、drugs:export取交集。远端缺字段、字符串true或网络失败不能默认允许；no-store响应。

页面选择医院后获取能力，每60秒及窗口重新聚焦时重新核验，可手动“刷新可用功能”。提交、合同上传、导出使用有效交集；初次加载、切换医院、查询失败均关闭写/导出入口。已有不确定请求仍可按原号核实，不自动写重试。查询失败明确提示，不把失败伪装为已授权或空目录。原业务接口仍逐次执行授权，能力提示不是写入凭证。

能力及目录/字典/详情/编码查询缓存键均加入当前用户身份；切换医院重新核验并关闭原详情，避免沿用旧范围。

## 修改清单

- SPD修改McpDrugReadRepository.java、McpDrugReadController.java；新增McpDrugCapabilitiesTest.java及OpenAPI契约。同步文件在imports/spd-mcp-readonly，无新迁移、无授权配置变更、无启动类修改。
- MCP修改DrugRemoteQueryController.java，新增DrugCapabilitiesTest.java。
- 前端修改services/drugRemote.ts、DrugRemoteManagement.tsx，新增DrugRemoteManagement.capabilities.test.tsx。
- 准备tests/integration/drug_capabilities_live.mjs、drug_capabilities_browser.mjs，原始开关均finally恢复，不持久化令牌。

## 验证及待办

SPD8项通过（能力3项、原导出5项），MCP4项能力交集/严格格式测试通过，前端6项通过（门控3项、原资料提交3项），TypeScript和生产构建通过。SPD测试初次JVM资源异常；停止的仅是Gradle构建守护进程，使用临时低内存解释模式重跑成功，未修改业务服务配置。

真实运行验收尚未执行：需重启SPD trace-service与MCP后端加载只读能力接口；不需重启前端、不需迁移或重新授权。之后验证同会话实时撤权、禁用绑定、远端不能扩大本地权限、临时测试绑定清理、浏览器缓存成功后断网关闭写入口及恢复后刷新可用。

当前状态：实现及隔离验证完成，等待重启后的双方真实联调，不标记整轮验收完成。

## 最终验收状态

用户重启后真实接口9项、浏览器6项通过；原目录导出浏览器9项与合同只读3项回归通过。临时绑定清理为0，testMCP原开关全部恢复，全程没有业务写入。MCP前端17173已补启动。第六轮验收完成，无需再重启；详见docs/testing/drug-capabilities-live-2026-11-05.md。
