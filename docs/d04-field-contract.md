# D04 字段、字典与编码映射契约交付说明

2026-11-26（Asia/Shanghai）。D04开发及自动验收完成；日常主体接口/页面、稳定摘要补丁及导出均已通过重启后核验，无剩余重启待办。PRD第9.1节及任务台账同步记录，正式医院业务签认单独跟踪。

## 本轮实现

正式实体77字段、申报44可写字段、当前编码映射16字段、编码历史16字段均有机器可读描述。正式字段由SPD-Z实际Jackson属性生成，可写字段来自原申报Draft及校验注解；MCP类型完整覆盖77字段，补齐pricePerUnit、reEntryAllowed两个派生字段。身份、生命周期和审批字段继续只读，没有扩张供应商授权。

元数据提供名称、Java语义类型、长度、必填、允许空值、默认值、字典类型、金额精度/边界、日期格式及wireTypes。contractVersion按字段契约和医院时区生成SHA-256；dictionaryVersion按当前启用分类和产品类别生成独立SHA-256。字典变更不假装成实体字段版本变更。

- 筛选类别仍限当前供货范围，包含历史停用项用于解释旧记录；申报/编辑类别提供院方全部启用项。历史停用值保留显示但不可作为新选择。
- 修改提交与最终审批都核对本次修改涉及的字典项，停用后不再落入正式目录；仅修改其他字段时不强制重写历史类别。
- MCP和SPD-Z均拒绝重复JSON键、尾随JSON、未知/只读字段。整数不接受小数或数字文本，Boolean只接受JSON布尔，日期必须为有效YYYY-MM-DD；拒绝隐式截断和强制转换。
- 采购价、零售价、包装挂网价DECIMAL(12,2)，制剂挂网价DECIMAL(12,4)。数值或十进制文本均可，先校验精度和范围后再写库；编辑/扩展表单保留金额文本。金额按十进制值比较，10与10.00不会生成无效修改申请；编码字符串不参与数值比较。
- 超出JavaScript安全整数范围的药品/关联长ID在MCP目录、申报及回查HTTP响应边界转十进制字符串，普通ID兼容数字。前端详情、编辑、正式药品回查、附件入口及选中导出接受number|string，禁止Number重写这些标识。内部签名、Java Long及SPD-Z真实主键保持原值。
- 计划停用时间scheduledSuspendAt带明确偏移；医院时区配置为spd.mcp.catalog-time-zone，当前默认/已验收Asia/Shanghai，元数据返回catalogTimeZone，修改该配置改变契约版本。普通历史日期保持原值，空时间不补当前时间。
- 导出保留旧12列顺序，扩展为76列（77个正式属性排除pendingChanges、approvalStep，再加入产品类别名称）。新增列标题用契约字段名；金额、编码、零值、false及日期均写字符串单元格，防公式执行。勾选导出继续保留来源字段及医院范围，排除上述内部字段。

## 空值与默认值

省略可选字段时保留院方领域初始化值，显式null仅用于允许清空的字段。采购价必填但显式0仍按原规则允许；未填不能默认为0。splitPolicy省略为MANUAL，显式null明确400拒绝；vbp/nationalNegotiated/temporary/innovative省略为false，显式null拒绝；referencePreparation、shortageDrugFlag保留null与false区别。零售价省略/空值按院方既有规则取采购价，defaultFrom已声明；手动新增入口的医保类别固定非医保，不能自报医保资格。日期、主体和生命周期均不由前端伪造。

## 接口及权限

| 接口 | 用途及范围 |
|---|---|
| MCP GET /api/spd-instances/{instance}/drugs/metadata | 当前授权供应商的完整契约、启用字典及筛选历史类别；需drugs:read与当前绑定 |
| MCP GET /api/spd-instances/{instance}/drugs/{id}/code-mappings | 完整当前映射；普通供应商本人供货范围，管理员沿用只读医院授权 |
| MCP GET /api/spd-instances/{instance}/drugs/{id}/code-mappings/history?page=0&size=20 | 新增只读编码历史；同上授权，页面20条，服务端size 1～100，page 0～100000 |
| SPD-Z GET /api/v1/integration/mcp/drugs/{id}/code-mappings/history | 原供应商签名及实时授权，猜测其他品规404；不是接收浏览器自报供应商 |
| SPD-Z GET /api/v1/integration/mcp/catalog-admin/drugs/{id}/code-mappings/history | 原管理员签名/客户端只读授权；不开放附件、采购或代理其他供应商修改 |
| 原申报/修改/重提接口 | 沿用提交权限、原幂等键、原审批和未知结果回查；MCP原始请求先严格解析再签名透传 |

当前映射超过200条明确413，避免截断成完整；历史稳定按createdAt/id倒序分页。无权/资源不存在时页面隐藏旧映射和历史，网络错误显示重试。旧授权目录全量导出上限5000条/10MiB，勾选导出上限200条，沿用原边界。

## 写入与回读

| 写入 | 持久化/读取闭环 |
|---|---|
| 44字段申报 | 原drug_dict_pending、原审批流程 → 纳入drug_dict/供应关系 → MCP正式详情与导出；全44字段逐一比对真实审批结果 |
| 金额/一般资料修改 | 原mcp_drug_edit_request.before_json/changes_json及drug_dict.pending_changes → 院方审批 → 正式详情/申请回执；原值、原号及结果不丢失 |
| 院方编码维护 | 原CodeMapping/CodeMappingHistory版本记录 → 当前16字段及16字段历史接口 → MCP历史分页；MCP没有新增编码维护写权限 |
| 元数据及字典 | 正式实体/申报约束、现有字典表、医院时区 → 元数据 → 动态表单、详情和导出 |

## 验收与部署

255项无跳过通过：MCP后端56、SPD-Z单元37、D04及D02独立库18、D03真实审批/来源回归13、前端交互131。包括真实44字段提交→院方审批→纳入→授权详情、金额文本修改审批、字典停用阻止最终应用、长ID实际MVC响应、未知/重复字段、类型/精度/空值、历史21条翻页和跨供应商404。测试来源在@Sql中显式声明，专用zlspd_display_upgrade_20261008每例事务回滚，不在共享业务库造药或代批。

两端变更Java编译、前端全量类型检查与生产构建通过。保留现有大包/Sass等构建提示，不影响构建通过。MCP编译为release17，SPD-Z为Java21；未修改启动类。浏览器真实testMCP登录及导航，D04新读取接口在独立Chrome上下文使用醒目标注测试样本；验证完整详情、历史分页/撤权、金额校验和精确长ID请求，零页面脚本错误、零业务提交。此证据不能当作共享库新版真实链路验收。

无新增Flyway迁移，无业务数据回填。共享库版本仍为MCP46/SPD-Z229；日常服务未启停。用户已正常重启，日常新版契约、历史接口、真实页面和授权导出核验通过。没有修改SPD-PR，也没有开发D06～D08新CG/GH/RK链路。下一模块D05合同、证照与采购准入。

证据：output/d04/final-evidence.json、contract-metadata.json、mcp-tests.log、spd-unit.log、spd-integration.log、spd-regression.log、ui-tests.log、mcp-compile.log、两端typecheck/build日志、browser-evidence.json及截图。可复用浏览器脚本：tests/integration/d04_field_contract_browser.mjs。

## 完整正式字段矩阵

以下77行由实际SPD-Z字段描述生成；“申报”仅代表可通过原申报/修改审批提出，不代表直接修改正式目录。只读字段的持久化可空约束与申报必填约束分别记录。返回DTO还可能增加产品类别名称、当前供货合同拦截原因、管理员只读范围标记等派生上下文。

| JSON字段 | 含义 | 类型/长度或精度 | 申报约束 | 默认/空值说明 |
|---|---|---|---|---|
| `insuranceMark` | 医保标识 | String | 只读 | 派生/只读 |
| `id` | 药品ID | Long | 只读 | 派生/只读 |
| `catalogSource` | 目录来源 | String / 24 | 只读 | 正式列可空 |
| `hisCode` | HIS编码 | String / 32 | 只读 | 正式列可空 |
| `hospitalDrugCode` | 院内药品编码 | String / 32 | 只读 | 正式列可空 |
| `genericName` | 通用名 | String / 128 | 必填 | 不允许null |
| `tradeName` | 商品名 | String / 128 | 可选 | 允许null |
| `dosageForm` | 剂型 | String / 64 | 可选 | 允许null |
| `specification` | 规格 | String / 64 | 必填 | 不允许null |
| `manufacturer` | 生产企业 | String / 128 | 必填 | 不允许null |
| `approvalNo` | 批准文号 | String / 32 | 可选 | 允许null |
| `atcCode` | ATC分类 | String / 16 | 可选 | 允许null |
| `specialFlags` | 特殊标识 | String / 128 | 可选 | 允许null |
| `englishName` | 英文名称 | String / 128 | 可选 | 允许null |
| `mahAddress` | 上市许可持有人地址 | String / 256 | 可选 | 允许null |
| `productionUnit` | 生产单位 | String / 128 | 可选 | 允许null |
| `productionAddress` | 生产地址 | String / 256 | 可选 | 允许null |
| `productCategory` | 产品类别 | String / 32 | 可选；字典PRODUCT_CATEGORY | 允许null |
| `purchaseCategory` | 采购类别 | String / 32 | 可选；字典PURCHASE_CATEGORY | 允许null |
| `platformItemId` | 平台品规ID | String / 64 | 可选 | 允许null |
| `listingStatus` | 挂网状态 | String / 24 | 可选；字典LISTING_STATUS | 允许null |
| `listingPricePrep` | 挂网价（制剂） | BigDecimal / DECIMAL(12,4) | 可选 | 允许null |
| `listingPricePkg` | 挂网价（包装） | BigDecimal / DECIMAL(12,2) | 可选 | 允许null |
| `insuranceCategory` | 医保类别 | String / 24 | 可选；字典INSURANCE_CATEGORY | 允许null；省略默认非医保 |
| `consistencyEvaluation` | 一致性评价 | String / 24 | 可选；字典CONSISTENCY_EVALUATION | 允许null |
| `referencePreparation` | 参比制剂 | Boolean | 可选 | 允许null |
| `shortageDrugFlag` | 短缺药品 | Boolean | 可选 | 允许null |
| `storageCondition` | 贮藏条件 | String / 24 | 可选；字典STORAGE_CONDITION | 允许null |
| `prescriptionType` | 处方类型 | String / 24 | 可选；字典PRESCRIPTION_TYPE | 允许null |
| `minDosageUnit` | 最小制剂单位 | String / 16 | 可选；字典MIN_UNIT | 允许null |
| `minPackageQty` | 最小包装数量 | Integer | 可选 | 允许null |
| `packagingMaterial` | 包装材料 | String / 32 | 可选；字典PACKAGING_MATERIAL | 允许null |
| `approvalDate` | 批准日期 | LocalDate | 可选 | 允许null |
| `validityMonths` | 有效期（月） | Integer | 可选 | 允许null |
| `minReceiptExpiryDays` | 到货最低效期（天） | Integer | 可选 | 允许null |
| `originalApprovalNo` | 原批准文号 | String / 32 | 可选 | 允许null |
| `minSaleUnit` | 最小销售单位 | String / 16 | 可选 | 允许null |
| `purchaseUnit` | 采购单位 | String / 16 | 可选；字典PURCHASE_UNIT | 允许null |
| `unitConversion` | 单位换算 | String / 64 | 可选 | 允许null |
| `distributorName` | 配送企业 | String / 128 | 可选 | 允许null |
| `contractCode` | 合同编码 | String / 64 | 可选 | 允许null |
| `supplierId` | 主供应商ID | Long | 只读 | 正式列可空 |
| `purchasePrice` | 采购价 | BigDecimal / DECIMAL(12,2) | 必填 | 不允许null |
| `retailPrice` | 零售价 | BigDecimal / DECIMAL(12,2) | 可选 | 允许null；默认来自purchasePrice |
| `splitRatio` | 拆零比 | Integer | 可选 | 允许null |
| `splitPolicy` | 拆零策略 | SplitPolicy | 可选 | 不允许null；省略默认MANUAL |
| `enabled` | 启用 | boolean | 只读 | 正式列非空 |
| `deleted` | 已删除 | boolean | 只读 | 正式列可空 |
| `pendingChanges` | 待审修改内容 | String / 255 | 只读 | 正式列可空 |
| `deletePending` | 旧版删除待审标记 | boolean | 只读 | 正式列可空 |
| `delistStatus` | 调出停用状态 | String / 32 | 只读 | 正式列非空 |
| `delistTrigger` | 调出停用原因类型 | String / 32 | 只读 | 正式列可空 |
| `delistReason` | 调出停用原因 | String / 256 | 只读 | 正式列可空 |
| `delistDate` | 调出日期 | LocalDate | 只读 | 正式列可空 |
| `scheduledSuspendAt` | 计划停用时间 | LocalDateTime | 只读 | 正式列可空 |
| `scheduledSuspendBy` | 计划停用发起人 | String / 64 | 只读 | 正式列可空 |
| `reentryBanUntil` | 禁入截止日期 | LocalDate | 只读 | 正式列可空 |
| `supplyExceptionType` | 供应异常类型 | String / 24 | 只读 | 正式列可空 |
| `alternativeDrugIds` | 替代药品ID | String / 512 | 只读 | 正式列可空 |
| `vbpContractExpiry` | 集采合同到期日 | LocalDate | 只读 | 正式列可空 |
| `vbp` | 集采中选 | boolean | 可选 | 不允许null；省略默认false |
| `nationalNegotiated` | 国谈药品 | boolean | 可选 | 不允许null；省略默认false |
| `temporary` | 临时采购 | boolean | 可选 | 不允许null；省略默认false |
| `innovative` | 创新药 | boolean | 可选 | 不允许null；省略默认false |
| `vbpAnnualQuota` | 年度集采配额 | Integer | 只读 | 正式列可空 |
| `vbpCompletedQty` | 已完成集采量 | Integer | 只读 | 正式列可空 |
| `vbpContractStart` | 集采合同开始日 | LocalDate | 只读 | 正式列可空 |
| `remainingSupplyDays` | 剩余供应天数 | Integer | 只读 | 正式列可空 |
| `exceptionMarkedAt` | 异常标记时间 | LocalDateTime | 只读 | 正式列可空 |
| `exceptionStatus` | 异常处理状态 | String / 16 | 只读 | 正式列可空 |
| `approvalStep` | 审批步骤 | Integer | 只读 | 正式列可空 |
| `firstTimeAuditStatus` | 首营审核状态 | String / 16 | 只读 | 正式列非空 |
| `firstTimeAuditAt` | 首营审核时间 | LocalDateTime | 只读 | 正式列可空 |
| `createdAt` | 创建时间 | LocalDateTime | 只读 | 正式列非空 |
| `updatedAt` | 更新时间 | LocalDateTime | 只读 | 正式列非空 |
| `reEntryAllowed` | 允许重新纳入 | boolean | 只读 | 派生/只读 |
| `pricePerUnit` | 最小单位价格 | BigDecimal | 只读 | 派生/只读 |

## 编码只读契约

| 模型 | 完整JSON字段 |
|---|---|
| 当前映射（16） | `id`, `drugId`, `traceCode`, `gtin`, `nationalDrugCode`, `nmpaDrugId`, `insuranceCode`, `nonInsurance`, `status`, `version`, `changeReason`, `replacedBy`, `conflictStatus`, `lastVerifiedAt`, `createdAt`, `updatedAt` |
| 历史快照（16） | `id`, `mappingId`, `drugId`, `traceCode`, `gtin`, `nationalDrugCode`, `nmpaDrugId`, `insuranceCode`, `nonInsurance`, `status`, `version`, `changeReason`, `replacedBy`, `conflictStatus`, `operatorId`, `createdAt` |

## 日常重启后核验及版本稳定性修复

2026-11-26用户重启后：真实77/44/16/16字段按名称与编译描述逐项一致，当前3个启用产品类别正确；testMCP本人9条、管理员54条。真实YP00047当前映射1/历史1，字段完整、历史总数与数据库一致，非法分页400，供应商跨范围详情/映射/历史403/404；管理员只读历史成功。真实Chrome页面未拦截读取，详情、历史及44字段编辑/金额约束、管理员只读正常，零脚本错误、零业务提交。实际授权Excel76列/9条、字符串单元格、无公式、本人范围。日常无超安全整数范围ID样本，该分支仍由独立回归证明。

另发现不同编译/Jackson getter发现顺序会使相同schema版本变化；新增失败复现并修复，仅按字段名规范化4组描述参与摘要，不改变表单/导出顺序。SPD-Z单元由36增至37项，再跑18项独立库全部通过；未变更部分结果仍有效，累计255项。当时稳定版本补丁尚需trace-service重启；用户已再次重启，下方补记及最终证据确认readChecksPassed和stableSchemaVersionLoaded均true，重启待办已关闭。代码和自动检查通过、业务样本回滚；无迁移或共享业务写入。

证据：output/d04/restart-api-evidence.json、restart-browser-evidence.json、restart-export-evidence.json、version-order-before.log；可复跑tests/integration/d04_restart_verify.mjs、d04_restart_browser.mjs和check_d04_restart_export.py。

## 稳定摘要补丁重启核验通过

2026-11-26，用户再次重启后，日常契约版本与字段规范化及医院时区摘要完全一致；接口、无拦截真实Chrome、授权Excel再次复核通过。testMCP9/管理员54、完整字段/字典、真实编码历史、非法分页和他企隔离正常，44字段编辑约束及管理员只读正确，导出76列/9条/全字符串/无公式/本人范围。零脚本错误、零业务提交，未启停任何项目。

原255项自动回归和两端构建证据不变，本次复跑日常读取、页面和导出。final-evidence.json中dailyRuntime四项均true、dailyRestartRequired为空；restart-api/browser/export三份证据passed=true。D04本机日常核验完成，正式医院业务签认仍单列，下一模块D05。
