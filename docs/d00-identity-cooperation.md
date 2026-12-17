# D00：企业身份变更与院方合作生命周期

2026-11-25；对应PRD第5节和M-ORG-01～09。范围仅MCP及SPD-Z。

## 已确认规则与页面

供应商管理每行提供“合作医院”和“企业身份变更”。正式医院以医保机构编码、企业以统一社会信用代码识别；明确标记的测试机构另行说明。普通编辑锁定已合作企业名称和法定代表人，信用代码变化按新企业建档，原账号、授权和历史不自动迁移。

供应商在“企业身份变更”填写新名称/法定代表人及原因，提交时核实全部合作医院状态。当前有效医院全部分别通过后，开始逐院生效，最后更新MCP主档。管理员可查看企业申请及历史，但不能冒充其他企业申报。SPD-Z在“审批流配置”配置“供应商身份变更”，在“我的审批”审批并查看原值、新值及跨院生效状态。

SPD-Z“证照管理 → 供应商详情 → 院方合作状态”维护日期、暂停、恢复和终止，需LIC/FULL。MCP“合作医院”选择目标医院后查看权威状态、原因和有效期。暂停/过期/未生效/终止拦截新普通和紧急采购；原订单履约入口不增加此项拦截，原有其他合规校验仍保留。终止后必须新申请合作并审批，不可直接恢复。

## 状态与恢复

身份申请：DISCOVERING核实有效范围 → VOTING逐院审批 → APPLYING全部通过后生效 → APPLIED更新MCP主档。非有效合作医院标记EXCLUDED并保留原因；无法核实时暂停，不能猜测跳过。

有院方驳回 → REJECTING结束其他未生效申请 → REJECTED；申请人可在跨院生效前撤回，形成CANCELLED。院方撤销墓碑阻止迟到POST重新受理。进入APPLYING不允许撤回，逐院按原号幂等生效，响应丢失保留进度，不提前更新MCP。原企业身份或医院范围冲突留CONFLICT，不覆盖新资料。

投递前保存请求与范围；不确定提交先回查，BLOCKED保留原号原正文，核实原因后显式重试。关闭弹窗/局域网HTTP通过getRandomValues生成原号并用sessionStorage保留；损坏暂存阻止盲目重提。服务端持久记录不依赖浏览器常驻。

## 接口与权限

MCP（路径均在/api）：

| 接口 | 用途与边界 |
|---|---|
| GET /master-data/suppliers/{id}/identity-changes/options | 本企业或当前管理员读，返回实际canApply和医院范围 |
| GET /master-data/suppliers/{id}/identity-changes | 企业申请与逐院回执、历史 |
| POST 同路径，Idempotency-Key头 | 本企业当前drugs:read及drugs:submit；名称/法定代表人/reason/expectedRevision；原号原文 |
| POST 同路径/{request}/refresh、retry、cancel | 核实进度、恢复原请求、撤回未生效申请；服务端状态校验 |
| GET /spd-instances/{id}/cooperation/state | 本账号映射医院及本企业的权威合作状态 |

SPD-Z正常管理（/api/v1）：GET /license/suppliers/{id}/cooperation-state及cooperation-history需要LIC/READ_ONLY；PUT cooperation-state需LIC/FULL、revision及10～500字reason。GET /license/identity-changes/{id}需LIC/READ_ONLY。审批使用统一引擎快照、当前角色/指定人、版本、参与人及决策日志。

SPD-Z签名入口前缀/api/v1/integration/mcp/cooperation：GET /state、/supplier-identity；POST /identity-changes；GET /identity-changes/by-key/{key}；POST同路径/apply及/cancel。仅按签名原租户、用户、企业、医院处理，apply/cancel路径原号须等于签名原号；不接收客户端指定其他上游地址或企业ID。

## 迁移与启用

MCP V45新增跨院协调、目标、历史和租约技术表；SPD-Z V226新增合作状态、历史、企业身份申请/撤销表和系统状态字典。不会回填既有企业身份或改写既有合作、药品数据。

新“供应商身份变更”审批流默认停用、步骤为空，需院方在审批流配置中设置真实步骤/角色并启用。示例审批人只出现在独立测试SQL，不能自动写入共享业务配置。正式机构官网核验仍由有权限的管理员基于实际证据确认，格式校验不代表官网实名核验。

## 验收记录

MCP独立MySQL：70项通过，包含双院投递/审批、原值保持、原号恢复、撤回、部分生效恢复、权限撤回、单企业账号、主档编码/版本和既有合作回归。SPD-Z独立MySQL/JPA：7项通过，覆盖审批仅投票、幂等生效、撤销墓碑、信用代码防篡改、日期/暂停/终止/版本及迁移默认停用。SPD-Z真实Spring/MockMvc专用库9项通过：签名受理、动态两级角色、第一步不得跳过、审批只投票、生效回执、统一已审批列表、未签名及停用流程拒绝和既有合作审批回归。MCP页面15项通过，涵盖局域网与弹窗重开、字段锁定、主档、管理员只读和损坏暂存。

两端后端编译、前端全量类型检查和生产构建通过。独立库每次随机创建并清理；全量前端检查在用户释放内存后完成。共享业务库精确迁移已完成：zlspd 225→226、spd-mcp 44→45；未执行repair，SPD沿用其既有validate-on-migrate=false，MCP迁移前严格验证通过。新企业申请、合作状态表仍为空，默认新审批流enabled=0，业务数据无测试样本写入。用户运行的8080/8082/18080/5173/17173及其PID未改变。

剩余业务签认：按用户习惯手动正常编译重启MCP后端及trace-service加载代码；院方配置真实审核步骤并启用身份变更审批流；实际供应商/院方页面走查及正式医院资料核验。代码及自动验收完成不等同正式医院上线签认。证据：output/d00中的mcp-tests.log、spd-tests.log、spd-full-tests.log、master-ui-tests.log、两端compile/typecheck/build日志、migration.log及migration-verification.json。
