# 医院医保身份与供应商合作接入

## 业务边界

医院医保机构编码为主要官方标识；内部ID、本地编号、执业登记号和法人信用代码分别保存。企业公共身份与各医院的合作、合同、证照、药品供应关系分层管理。当前批次实现身份主档和合作申请审批闭环，不自动更改原有药品与采购准入规则。

## 页面入口

- MCP「医院管理」：名称/本地编号、医保机构编码、城市、状态筛选；编辑、详情、合作供应商和选中记录CSV导出。
- MCP「供应商管理」：企业信用代码和核验资料；合作医院、多医院药品目录维护入口。供应商只能访问其本人绑定企业；接入管理员维护正式主档。
- MCP「合作医院」：选择本人有身份绑定的医院，核对两端医院资料，填写10至500字说明并提交；查询本人申请、核实结果、原号重试。
- SPD-Z「证照管理→本院接入身份」：管理员维护本实例的医保身份。正式医院需医保编码、官网链接和核验依据；本机测试必须标为联调医院并留空官方医保编码。
- SPD-Z「审批流配置→供应商合作」：确认院方步骤与角色后启用。首批内置模板默认停用。本机后续真实验收已通过管理API启用，并沿用现有企业审核的质量→药库→药学三步，不以同步替代院方审批。
- SPD-Z「我的审批→供应商医院合作」：查看原申请、院内真实证照、企业首营/锁定状态；按配置通过或填写原因驳回，历史可回查。

## 统一身份字段

医院身份共用：`insuranceCode`、`registrationNumber`、`creditCode`、`province`、`district`、`address`、`institutionType`、`testInstitution`、`verificationStatus`、`verificationSource`、`verificationNote`、`revision`。`name`及本地编号分别来源于主档；SPD-Z本院配置使用`name`、`localCode`。

企业公共身份：`creditCode`、`legalPerson`、`address`、`businessScope`及核验信息。两端正式企业主键可以不同，合作申请按经管理员配置的映射和企业信用代码核对，不按名称匹配。现有院方证照、首营、黑名单和药品资格继续从SPD-Z实际业务表读取。

医保编码与企业信用代码不得靠默认值补齐；已核验的官方编码不能通过普通主档编辑改写。当前官网核验为人工核验记录，未宣称自动连接国家查询系统或获得全国全量目录。

## 接口与一致性

MCP主档：`GET/POST /api/master-data/hospitals`、`PUT /api/master-data/hospitals/{id}`；供应商使用`/suppliers`对应路径。`identity`随基础资料原子保存；版本过期返回冲突，官方编码唯一冲突不覆盖其他主档。身份历史为`GET /api/master-data/{hospital|supplier}/{id}/identity-history`，仅管理员读取。

本人合作目标：`GET /api/master-data/suppliers/{id}/cooperation-targets`，来源是本人真实接入绑定，不要求预先合作；技术身份绑定不代表正式业务准入。

合作申请：`POST /api/spd-instances/{instanceId}/cooperation`，正文为`{supplierId,hospitalId,reason}`，须带`Idempotency-Key`。服务端持久化身份与原文后，以MCP-WRITE-V2签名提交SPD-Z。供应商ID、用户ID、实例地址及密钥均由服务端绑定确定。

本人列表：`GET /api/spd-instances/{instanceId}/cooperation`；主动核实：`POST .../cooperation/by-key/{key}/refresh`；医院字段核对：`GET .../cooperation/identity-check`。

SPD-Z服务间入口：`POST /api/v1/integration/mcp/cooperation`、`GET .../cooperation/by-key/{key}`和`GET .../cooperation/hospital-identity`。GET签名与POST正文签名分别校验，不兼容降级。正式医院医保编码必须匹配；联调医院必须双方明确标识且本地编号一致。企业信用代码与SPD-Z真实企业一致。

本地状态：`RESULT_UNCERTAIN`提交结果待核实、`NOT_ACCEPTED`院方未受理、`PENDING`院方审批中、`APPROVED`合作已通过、`REJECTED`院方已驳回。状态不等价于采购资格。未知结果不猜测失败，保留原号核实；确定未受理或驳回后可按新号修正申请。

后台每15秒扫描，每轮至多4条，单条至少间隔30秒；只回查原申请，不自动重发POST。配置项`app.cooperation.reconcile-enabled`、`app.cooperation.reconcile-delay-ms`可调整。页面打开时每10秒读取本地记录；审批结果不依赖页面保持打开。

## 迁移与验收状态

- MCP V44：新增`master_identity`、`master_identity_history`、`supplier_cooperation_request`；已在共享`spd-mcp`执行。
- SPD-Z V224：新增`mcp_hospital_identity`、`mcp_supplier_cooperation_request`及默认停用的合作审批系统模板；已在独立验收库执行；用户明确批准历史校验差异风险后，共享`zlspd`也已完成224。
- SPD-Z完整运行依赖的只读验证确认V6/V7/V14/V61/V105历史校验和不同；四个Java迁移可以解析。没有执行repair，没有修改旧脚本或原校验配置。
- 共享V224执行被自动审批审查拒绝：在历史漂移未处理时沿用既有`validate-on-migrate=false`迁移的具体风险尚无明确授权。用户已随后明确批准该范围，V224已完成；旧差异和旧记录未被改写。
- 后端：MCP48项通过，其中14项为真实独立MySQL身份/合作测试，包含签名HTTP接收端；SPD-Z127项真实独立库审批回归通过，其中合作新增7项。
- 前端：26项组件回归通过；两端前端构建、MCP类型检查通过。浏览器交互测试使用明确隔离的测试API样本，不冒充共享库真实业务联调。

## 日常启用顺序

本机共享V224、联调医院/企业身份和合作审批配置已完成，新版真实链路验收已通过。日常使用前正常重新编译并重启trace-service及MCP后端，再刷新前端。新增正式医院仍需管理员核验真实医保机构编码及本院角色配置；独立医院和多医院真实部署范围另行验收，不能用本机单医院测试替代。

本轮临时前端使用随机空闲端口，验收后关闭；未替用户停止或重启日常项目。


## 本机真实验收后状态

共享版本MCP44、SPD-Z224；testMCP与SPD-Z本机联调医院身份配置完成，官方医保编码仍为空且明确为联调医院。真实页面通过驳回重提、三步逐级批准、MCP后台自动回写、原号重复提交和历史回查；原企业资格、证照和订单不变。两个明确标记的测试申请COOP-1/COOP-2保留可追溯。临时服务已清理，日常进程需正常重新编译重启后再使用新功能。详见当日工作日志“用户明确授权后”章节。
