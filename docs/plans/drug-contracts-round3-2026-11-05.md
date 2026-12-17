# 第三轮：自身合同及附件

## 已核对事实

SPD DrugContract只有drug_id、distributor_name、contract_code及文件信息，没有可信supplier_id。原DrugContractController只做DIR模块权限，不保证供应商范围。不能将能看药品等同于能看其所有供应商的合同，也不按配送企业名称猜测归属。
DrugContractService上传调用原FileStorageService并创建drug_contract；对象仍在SPD。当前上传不是幂等接口，文件与数据库事务不能当然视为原子，需单独处理清理和未知结果。

## 当前实现

SPD V208新增mcp_contract_owner，明确client/CG租户/supplier/uploader到contract_id的归属；旧合同不自动回填。
新增McpDrugContractRepository/Controller：GET /api/v1/integration/mcp/drugs/{drugId}/contracts及/{contractId}/content。每次读签名授权后校验当前药品供应范围，再按client/tenant/supplier匹配合同所有权。元数据不含存储键、预签名URL或其他供应商名称。未知归属默认不可见。
文件最大20MiB，缺失/未授权404，未知或超大文件413，强制application/octet-stream附件下载、no-store及nosniff。只有在完成归属校验后才从SPD存储取流。当前尚无MCP代理或上传路径，不能将此当成附件已交付。

3项隔离测试通过：隐藏药品不查合同/存储、无合同归属不查存储、合法文件下载响应不泄露对象键。Gradle编译通过。

## 下一步

1. MCP使用后端签名的固定合同路径代理元数据和文件；浏览器通过带认证fetch获取文件，不把token放URL。
2. 合同上传独立授权、文件摘要/元数据签名及幂等，服务端验证文件类型/大小和供应商范围；既有can_submit不自动代表合同维护权限。
3. 上传创建合同归属时，失败清理/结果核实由SPD处理；不可出现成功假提示或公开未归属文件。
4. 页面展示自身合同、上传结果及受控下载，使用明确标注的测试文件验收字节一致性、空态、未知归属/其他供应商/猜ID拒绝及超时。
5. 两端接口接完再统一重启加载迁移，当前不用单独重启。

本轮不改变药品审批、库存或结算规则，不把合同附件接入扩展为院方合同审批系统。

## MCP读取适配阶段

已新增DrugContractTransport/Controller，通过后端GET签名固定药品/合同路径。合同元数据限制2MiB，文件声明大小限制20MiB；逐块转发时检查实际字节数，结束/错误/客户端断开后关闭上游流。强制附件、no-store、nosniff，保留404/403/413语义，不接受浏览器远程URL。
新增requestBlob认证下载及DrugContracts详情区。令牌在请求头，完整读取Blob后才触发本地保存；失败不显示成功。尚未接入上传，不显示假上传按钮。
验证：MCP合同传输3项测试、配置边界2项测试通过；前端下载3项测试及原提交3项测试通过；TypeScript通过。SPD归属3项测试此前通过。这里只是隔离验证，真实合同字节与跨供应商下载尚未验收。
新增/修改文件：server drugremote/DrugContractTransport.java、DrugContractController.java及测试；app/lib/api.ts、api.download.test.ts；DrugContracts.tsx、DrugRemoteManagement.tsx。
下一步先完成上传授权和幂等，再统一重启加载V208并进行真实文件联调；当前不要求单独重启。

## 上传实现阶段（待真实联调）

SPD V209新增独立can_upload_contract默认false、mcp_contract_upload幂等结果及mcp_contract_cleanup持久对象登记。CG V33仅登记drugs:contracts:upload权限，不自动授予角色。
V3签名规范串以换行连接：MCP-CONTRACT-V3、POST、raw target、client、tenant、user、supplier、uploadKey、原始文件SHA256、UTF8文件名标准Base64、MIME、有效期或空串、timestamp、nonce。签名验证后检查PDF/PNG/JPEG扩展名+MIME+文件头及有效期，限制10MiB；不声称完成恶意文件扫描。can_submit不等同于上传权。
SPD上传事务复用DrugContractService.uploadReservedContract新增回调：原服务生成对象键后、写文件前，由独立事务登记清理任务；旧院内入口仍调用同一实现但无回调。合同、归属、上传结果在外层事务一起提交，IOException也回滚。完成后独立查询真实提交结果：已提交保留文件，回滚删除已登记对象；删除失败保留任务重试。恢复工作器只处理本接入登记的对象，锁定上传结果以避免删除未提交的正常文件，十次失败后仍保留任务，不静默丢弃。
CG新增DrugContractUploadTransport/Controller，接收受限multipart，在内存取字节签名后以原始二进制发SPD；不自动重试。新增按原号结果查询。POST5xx/传输异常表示结果待核实，不能显示失败后直接换号。
前端ContractUpload仅在独立权限下显示上传。会话只保存上传号、文件摘要和元数据，不保存文件字节或token；刷新可先查询，重试必须重新选同名同类型且字节相同的文件。曾有未知结果时，后续403不能抹去不确定性，也不能直接开启另一份上传。此规则同时回归药品资料提交，防止未知结果被后续拒绝误判。

新增SPD文件：McpContractUploadAuthorization/Repository/Service/Controller、McpContractCleanupQueue/Worker、V209及对应测试；修改McpDrugReadRepository及DrugContractService回调边界。
CG新增DrugContractUploadTransport/Controller、V33、services/drugContractUploads.ts、ContractUpload.tsx及测试；修改DrugContracts、DrugRemoteManagement及未知结果状态处理。
验证：SPD27项授权/清理/合同/原资料测试、CG18项传输与边界测试、前端8项测试均通过，TypeScript与Vite构建通过。仅为编译/隔离测试，真实并发上传、存储回滚清理、字节一致、跨供应商下载和页面上传尚待验收。
下一步重启MCP后端及SPD trace-service，加载V33、V208、V209及接口；之后仅给测试身份独立授权，使用明确无效的测试合同样张联调。当前没有开启任何合同上传权限。

## 真实验收进展与最后修复

上述为分阶段历史记录，最新结果见`docs/testing/drug-contracts-live-2026-11-05.md`：仅testMCP已独立授权，真实接口17项、跨供应商等边界13项、浏览器响应丢失恢复与下载4项通过；真实MySQL/MinIO回滚和删除失败恢复集成测试1项通过（未跳过）。

新增/修改文件：SPD `config/MinioProperties.java`移除重复Component注册；`McpContractUploadService.java`上传事务READ_COMMITTED解决并发回执旧快照；`common/FileStorageService.java`新增deleteForCleanup，`common/MinioCircuitBreaker.java`严格检查两个存储位置；`McpContractCleanupQueue.java`使用严格删除。新增`McpContractStrictDeleteTest.java`、`McpContractCleanupLiveTest.java`，更新清理队列测试。同步源位于`imports/spd-mcp-readonly/`（存储类位于storage子目录）。运行服务仍需重启trace-service加载最后的严格删除修复，再观察定时任务；MCP无需重启，启动类未改。

最终状态：用户完成最后一次重启，运行服务定时器真实故障保留及自动恢复7项通过，重启后原回执/列表/下载3项通过。严格删除修复已在运行服务中验证，本轮本机合同附件接入验收完成。详细证据见验收文档最后一节。
