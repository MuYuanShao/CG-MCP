# 第二轮：供应商资料提交与结果回查

## 范围及当前事实

首轮已验收的只读接入保持独立。本轮目标为受权用户提交新药资料、按本人来源回查受理/审批状态、退回补充重提及历史；合同附件不在本轮。

已核对：SPD DrugInfoController的pending搜索/详情/更新为院内DIR接口，无MCP来源归属。DrugDictPending有supplier_id、applicant_id、PENDING/APPROVED/REJECTED/IMPORTED状态，但没有外部提交号或请求摘要。更新院内待审记录不等于供应商安全重提契约。DrugCatalogService.createDrug校验可信申请人并调用原工作流，不能伪造JWT、X-User-Id或直接使用共享管理员身份。

现有McpRequestAuthorization签名不包含正文，只用于已发布GET只读接口；不得直接复用到POST。写入必须使用独立的版本化签名规范，包含正文SHA256、幂等键、方法、路径、客户端、租户、用户、供应商、时间及nonce。

## 实施顺序

1. 明确外部供应商申请人在SPD原工作流中的身份及审计表示，核对申请人相关权限/回避/退回逻辑；保留原院内创建入口与既有流程。
2. 新增独立写授权can_submit，默认关闭，CG drugs:submit与SPD授权取交集；read权限不可提交。
3. SPD通过Flyway新增来源提交/历史技术表；唯一键(client,tenant,user,submissionKey)，摘要相同重放返回同一受理结果，摘要不同409。技术提交与待审创建处于同一事务；失败不能残留半份业务记录。
4. 外部DTO采用字段白名单；supplierId、申请人、审批状态、院内管理属性由SPD服务端解析或拒绝，不接受浏览器覆写。
5. 提交、本人列表、本人详情与结果查询；accepted仅说明受理，须与APPROVED/IMPORTED区分。
6. 超时显示结果待核实，按原幂等键查询，不自动换键重复提交。
7. 退回后是否可补充由SPD真实状态及工作流规则决定；按版本校验、记录历史，再正常重启或推进原流程。不能把REJECTED一律当成可直接修改。
8. MCP表单字典来自SPD真实表单元数据，不以首轮distinct历史值代替完整可提交字典。

## SPD拟修改范围（实施前告知）

- integration/mcp下新增写授权、提交Controller/Service/DTO/归属查询。
- Flyway新增提交来源、幂等结果及历史技术表，新增写授权字段默认false。
- DrugCatalogService新药创建调用边界及相关申请人审计适配：仅在核对工作流依赖后改动，不跳过准入校验。
- 当前只读Controller、签名格式和已验收药品业务规则不作为写入的隐式授权。

## 验收门槛

真实提交→一条待审；同键同内容重放不重复；同键不同内容409；另一个用户/供应商不能读写该提交；关闭写授权拒绝；原审批结果回查可见；退回重提遵从原流程；超时后结果核实不重复建单；首轮13项真实检查及7项边界/故障回归通过。

状态：接口及工作流核对进行中；尚未交付提交接口，未开放任何写权限。

## 写入基础阶段结果

已新增SPD V206：can_submit默认false、mcp_drug_submission及history技术表；CG V32仅登记drugs:submit权限，不自动授予任何角色。
已新增McpWriteAuthorization，V2规范串依次为MCP-WRITE-V2、POST、raw path+query、client、tenant、user、supplier、idempotencyKey、原始正文SHA256(hex小写)、timestamp、nonce，以换行连接。正文限256KiB，时效120秒，服务端检查显式写授权与双端供应商一致后验证签名，再消耗nonce。现有只读协议不变。
六项SPD安全单元测试通过：有效正文、正文篡改拒绝、幂等键篡改拒绝、只读身份拒绝、nonce重放拒绝、旧签名版本拒绝。测试使用真实HMAC，仅授权仓储使用隔离测试替身，不替换业务API。
新增/修改文件：SPD integration/mcp/McpWriteAuthorization.java、McpDrugReadRepository.java、对应测试McpWriteAuthorizationTest.java、db/migration/V206__mcp_drug_submissions.sql；CG db/migration/V32__drug_submission_permission.sql。
当前仅准备结构与写鉴权，尚未实现提交事务/幂等结果查询或创建待审接口，不得将唯一键建表等同于幂等业务验收。现有用户写权限没有开启。无需为本阶段单独重启；接入完整提交事务后统一加载迁移。

## SPD提交事务阶段

新增McpSubmissionOwner、McpDrugSubmissionRepository/Service/Controller。POST /api/v1/integration/mcp/drug-submissions使用V2写签名；GET列表、/{id}、/by-key/{key}使用既有读签名，均按client/tenant/user/supplier限定本人数据。receipt分开accepted、businessStatus、formalDrugId，不将受理视为准入。
外层@Transactional先INSERT IGNORE技术提交唯一键，再SELECT FOR UPDATE比较摘要和供应商。旧记录直接回原receipt；同键不同内容/供应商409；新记录调用原准入创建并记录pendingId及SUBMITTED历史，异常回滚。此并发/回滚行为尚待真实数据库验收。
DrugCatalogService抽出private createDrugWithApplicant；原院内入口仍只认可currentUserContext；新增createExternalDrug仅供已验证写Subject使用，申请人记为mcp_加来源身份摘要，区别于院内数字用户，不注入X-User-Id。原证照/重复/禁入/字典/工作流规则保持共用。
当前外部Draft只开放普通新药基础字段，拒绝supplierId、status、申请人及院内属性。特殊通道、编码及附件未在此DTO开放，不应误认为本轮最终表单已完整。
SPD编译、6项签名测试及4项提交服务分支单元测试通过；未执行真实创建、幂等并发、事务回滚、外部申请人真实审批和本人越权端到端验证。MCP适配、表单、退回重提仍未完成；不开放现有用户写权限，不需本阶段单独重启。

## MCP适配及基础页面阶段

新增DrugSubmissionTransport/Controller：POST V2签名原始实际发送字节，不自动重试；未知写入结果返回SUBMISSION_RESULT_UNCERTAIN/503，保留原键查询。GET本人列表、详情、按键查询和表单选项使用只读签名。请求校验CG drugs:read，POST还须drugs:submit，SPD另查can_submit。
新增前端services/drugSubmissions.ts和components/drugremote/DrugSubmissions.tsx，药品页内增加资料提交与本人记录。固定提交号及该次正文保存在浏览器sessionStorage（按账号+实例隔离，不保存token）；未决结果锁定表单，只能原键原正文重试/核实，查询404不视为提交失败。receipt展示受理与业务状态的区别。现为普通新药基础资料，退回重提/完整历史页尚未实现。
SPD新增form-options，从真实启用PRODUCT_CATEGORY字典读提交选项，不使用历史distinct值。
本轮验证：MCP11项后端边界/传输测试、SPD10项签名/资料分支测试、前端2项未知结果/只读页面测试通过；TypeScript及Vite构建通过。尚未宣称并发幂等、回滚或浏览器真实提交已通过。
下一步需重启MCP后端及SPD trace-service，让V32/V206及新接口生效；随后仅对测试身份显式授权并做真实联调。当前未授予任何用户写权限。
