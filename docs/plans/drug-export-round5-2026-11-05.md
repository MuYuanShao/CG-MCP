# 第五轮：授权目录导出

按原逐步设计第11项先交付供应商范围导出。实施前已告知SPD修改范围，并先形成docs/api/drug-export-openapi.yaml。

## 业务边界

SPD原DrugCatalogService.exportExcel是院内全量导出，不能直接代理。batchImport在校验后直接drugDictRepository.save正式目录，并可能创建编码映射，不经过本次供应商资料待审契约；本轮不开放该院内导入入口。

新增SPD受限GET /api/v1/integration/mcp/drugs/export，既有GET HMAC绑定完整筛选查询串，另检查独立can_export。CG GET /api/spd-instances/{instanceId}/drugs/export要求drugs:read与drugs:export及本人启用绑定。导出来自与目录列表完全相同的供应关系及筛选查询，页面不自行拼全院数据。

## 已完成实现

- SPD V210新增can_export默认false；McpDrugReadRepository新增独立授权检查；McpDrugExportService/Controller生成XLSX。保留12个目录基础白名单字段，文本用字符串单元格写入，禁用公式解释。最大5000条、10MiB，超限413，空范围为合法列头文件。
- CG V34登记drugs:export，不自动授予角色。DrugExportTransport/Controller后端签名固定路径和完整URL编码筛选条件，认证读取完整且长度符合声明的文件，验证内容类型及ZIP文件头，错误不当作成功文件。no-store、nosniff及安全附件名。
- DrugExport.tsx接入药品查询区，仅独立权限可见，使用已查询的名称条件和当前剂型/类别，导出全部匹配记录。浏览器请求头认证，完整Blob后保存文件，无自动重试。
- 原启动类、审批、合同及原院内导入导出行为未修改。

## 验证与下一步

SPD5项测试通过：独立授权拒绝、受权过滤透传及公式文字、5000条上限、空范围列头、无效条件；CG5项测试通过：完整URL签名与字节代理、查询和导出权限交集、远端403/413保留、HTML假成功拒绝。两端编译、前端TypeScript及Vite构建通过。

已准备tests/integration/drug_export_live.mjs与check_drug_export.py，检查真实全范围/筛选/空结果XLSX逐字段等于当前授权查询、无公式、文件头及认证拒绝。尚未运行真实导出，未授予任何用户导出权限。

待重启SPD trace-service与MCP后端，加载V210和V34及接口后，仅为testMCP配置独立导出角色与SPD授权，再做无权限、关闭SPD授权、跨供应商范围、筛选文件与浏览器下载真实验收。前端无需重启；后端未加载前不能将本阶段标记完成。

## 文件清单

SPD源码同步位于imports/spd-mcp-readonly：V210__mcp_drug_export.sql、McpDrugExportService.java、McpDrugExportController.java、McpDrugExportServiceTest.java；修改McpDrugReadRepository.java。
CG新增V34__drug_export_permission.sql、DrugExportTransport.java、DrugExportController.java、DrugExportTransportTest.java、DrugExport.tsx；修改DrugRemoteManagement.tsx。新增OpenAPI契约与上述真实测试脚本。

## 重启后最终状态

两端迁移已成功加载，仅testMCP授予独立导出权限。真实文件14项、授权7项、跨供应商边界9项、浏览器9项、签名安全5项分组检查均通过；临时绑定、临时root导出角色及测试供应关系均已清理。当前阶段验收完成，无需再次重启，详情见docs/testing/drug-export-live-2026-11-05.md。
