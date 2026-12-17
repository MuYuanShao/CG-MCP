# 药品目录双来源与双向同步实施记录

## 最终状态

本轮开发和本机新版本联调已完成，详细最终入口、字段契约、同步规则、数量、权限/负向检查、测试及清理证据以[使用与验收说明](../drug-catalog-dual-source-integration.md)为准。下文“正在实施/待完成/最新检查点”为过程记录，不能覆盖最终状态。31,946条来源快照已发布并保留，周期更新已启用，首个计划2026-11-24 12:29:47；本轮临时4724/34880和别名已清理。日常 readiness 证明两端都需编译重启，不将临时版本测试当成日常版本已生效。

## 最新检查点 2026年11月23日12时12分

用户补充公开目录https://yycg.hnsggzy.com/HomePage/MedicalInformationSQuery.aspx，iframe DrugInformationQuery.aspx。已核实公开表单翻页，不需原登录站点账号。实际31,946条/1,598页。低频串行全量采集中：functions exec进程session92874（命令node --use-system-ca --max-old-space-size=512 tests/integration/hunan_public_catalog_collect.mjs），状态在output/hunan-catalog-20261123/status.json，12:12已完成1,092页/21,840条。不能终止或重跑覆盖现有rows.jsonl；等待同一进程直到complete=true，然后核对唯一platformItemId+catalogCategory键与总数。

已新增：MCP V41调度配置与任务表、V42湖南公开来源分代快照。DrugSyncSchedule/Controller/Worker可按用户/医院保存默认延迟、结果回查周期，后台保留原请求号并先核实后写，实际角色/绑定新鲜校验在DrugSubmissionTransport.scheduledExchange，不设置AuthContext。源码需继续复查边界并实际端到端测试。HunanPublicDrugClient用正常公开表单、全title字段与真实0价，HunanDrugSource后台按完整版本发布；公开站漏中间证书，resources/certs/hunan-public-intermediates.pem来自Windows已验证公开中间链，只作为PKIX CertStore补链，不提升为信任根、不关闭TLS校验。Java真实前两页和解析3项已通过。

新增HunanSnapshotImport：仅操作员启动参数app.drug-source.initial-snapshot指向已完成公开采集目录时导入首轮快照，完整条数/唯一键核对后发布，不接受浏览器文件路径。尚未运行/验证此导入。全量采集完成后可在临时MCP18081启动时用该参数正常入来源库，避免重复抓取整个官网；未来周期刷新由Java来源客户端正常抓取。

SPD-Z V220增加DrugDict/DrugDictPending catalogSource及待审productionUnit/productionAddress/originalApprovalNo，toPending和CatalogInclusionDelegate同步复制；McpDrugSubmissionService.Draft扩为44个可维护字段，保留10参数构造供旧批量预检；手动来源强制MCP_MANUAL/非医保，不允许客户端冒用供应商和医保来源，正式纳入时生成nonInsurance=true映射。McpDrugSubmissionRepository原稿回查扩为同Draft字段并规范日期/布尔类型。新来源字段后总持久化字段74，app/services/drugCatalogFields.ts中文标签/全类型已重生成，清单output/drug-catalog-field-inventory-20261123.json。需进一步审查金额小数位和新来源数据的字段口径，完整新增/审批/重提浏览器验收仍未完成。

本轮已通过SPD全字段及申报/原采购选定回归（output/drug-catalog-draft-regression-20261123.log BUILD SUCCESSFUL）、MCP drugremote94项回归（含Java官网live2页及4项调度测试）、前端33项（目录/申报/主数据/采购/新增多院2项）及typecheck。最新源码HunanSnapshotImport和enqueue幂等回执前置更新后尚需编译/定向测试；源码未完整review。未启动本轮任何临时前后端或修改用户绑定/业务单据，日常服务仍旧版本，不能称新功能生效。

待续：完成来源采集导入；实际新业务双端验收（需临时trace28080新V220、MCP18081新V41/V42及本轮前端预览18173，不改原实例base，使用临时别名并验收后清理）；验证全字段新增/重提/审批纳入/后续变更、可调触发与后台原号回查、源数据全量分页、供应商多院与目录页面边界；补充源码审查、安全/负向用例及最终构建；写两端当天日志与知识库最终状态；清理所有自启动临时进程/夹具后明确日常重启要求。用户要求“继续直到完成我的任务”，不要此处以文档或部分功能结束。

用户要求持续实施至完成。规范见 ../knowledge/drug-catalog-business-rules.md。范围仅MCP与SPD-Z，修改前告知，不改启动类/IDEA，不操作SPD-PR，不能把官网SPA首页200当作全量目录可用。

## 正在实施

- DrugRemoteManagement新增catalog/submissions模式，采购已移出，资料/本人对接记录移至新业务菜单“药品资料申报”，接入配置移至“药品接入管理”。尚需测试、完善目录内非医保新增弹窗和纯目录文案/列。
- SupplierDrugHospitalsController新增供应商多院只读入口，管理员需integration:manage，普通用户需drugs:read且有该供应商绑定；每院canRead基于当前用户绑定，不冒用供应商。SupplierDrugCatalogs及供应商行内维护按钮已接入，尚需测试和完善当前医院不可切到该供应商其他医院范围。
- SPD-Z McpDrugReadRepository dto改为院方DrugDict完整实体同Jackson序列化，分页批量预取避免N+1；metadata增加catalogFields。生成MCP drugCatalogFields.ts（73持久化字段），详情显示完整字段，尚需中文标签。全字段集成回归mcpCatalogContainsEveryHospitalDrugFieldWithoutLossOrForeignAccess已通过（独立库，包含列表/详情/元数据及外供应商隔离）。证据output/drug-catalog-fields-tests-20261123.log。
- 前端typecheck已通过一次（以上最新代码），未运行本轮前端/Java MCP回归、完整构建或新双端页面验收。

## 待完成

1. 独立非医保新增能力（含来源标识、医保标识和全字段申报/审批纳入/重提/回读），不能只扩展读取字段。
2. 可管理的触发时刻/周期和可靠后台队列，保留幂等号、权限撤销/绑定变化校验、未知结果回查及取消；官网采集与双向同步配置分开。
3. 官网全量真实数据接入及持久化/同步职责设计。目前未拿到认证资料，继续核查公开入口并向用户澄清需要湖南平台会话而非MCP账号。
4. 适配原前端测试（原测试把申报嵌在目录当标准），加页面边界/多医院/字段完整性回归、MCP后端权限隔离测试，完成类型/构建及真实双端验证。
5. 更新字段清单/接口文档和双方今天日志，清理本轮临时服务/夹具，明确日常服务需重启。尚未启动任何本轮临时服务。

## 官网核查

用户提供 https://tps.ybj.hunan.gov.cn；浏览工具抓取超时，但本机Invoke-WebRequest成功返回SPA首页，公开脚本/tps-local/js/app-a26e26.js（约5.8MB）已只读保存output/hunan-tps-app-20261123.js。公开脚本含catalog/drug/list路由（chunk212 module8683）以及/web/trans/drug/pubonln/prodentp/page POST查询声明；通用请求头从localStorage读取token/refreshToken，不能把路径声明当作匿名数据权限。/tps-local/#/catalog/drug/list返回的仍为461字节SPA，不证明真实目录数据可读。尚未尝试任何登录或绕过认证。

## 构建与环境

Windows PowerShell；MCP D:/CG-MCP/CG-MCP可写，SPD-Z D:/spd-Z-deploy/spd-Z-deploy需exec require_escalated。SPD AGENTS根目录是唯一该仓库规则文件（不允许业务mock/种子，新增测试@Sql明确来源）。测试独立MySQL库zlspd_display_upgrade_20261008，环境SPD_DISPLAY_ACCEPTANCE_DB同名。Gradle从SPD backend工作目录启动，低内存单线程，-I MCP output/stage5-gain-tests.init.gradle使用C:/Users/Admin/AppData/Local/Temp/spd-stage5-gain-build-20261119独立编译目录。Maven离线D:/Maven/apache-maven-3.9.16/bin/mvn.cmd，Java/Node任务串行避免内存崩溃。当前无本轮临时服务。

前一次采购单173补投任务已完成，不得再补投或删除；output/purchase-delivery-repair-20261123.json为用户原单，需保留。此前28080 PID16004已停止。用户尚未确认重启加载采购默认路由修复；不要把临时测试版等同日常服务生效。
