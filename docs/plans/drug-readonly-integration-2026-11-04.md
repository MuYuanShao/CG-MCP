# 药品只读接入实施基线

日期：2026-11-04。本文记录已核对事实与待实现契约，不代表接口已交付。

## 已确认范围

- 首期仅目录分页查询、药品详情、真实字典；无提交、审批、合同写入。
- 供应商及管理员均可访问，但只能访问已授权医院和供应商范围；管理员不自动获得全量药品。
- 一个 MCP 用户只对应一个 SPD 供应商／配送商名单身份。跨实例绑定须校验同一业务主体，不能借实例切换代表另一供应商。
- 药品业务与数据仍在 SPD-Z，MCP 只保存接入配置、身份映射并适配远程请求。
- 修改 SPD-Z 前告知用户具体文件和影响。验收为本机真实接口联调及演示。

## 代码核对结果

| 能力 | 已有代码 | 接入缺口 |
|---|---|---|
| 医院实例 | CG IntegrationRepository.instance 按 tenant_id 和 id 查询 | endpoint 是既有消息地址，不能直接作为药品 API base |
| 当前身份 | CG AuthenticatedUser 含 tenantId、username、role、permissions | 没有 SPD supplierId；需通过服务端受控绑定解析，浏览器不可自报 |
| 药品列表 | SPD GET /api/v1/drug-catalog/list，page 从 0 开始 | supplierId 可选且为请求参数，不是可信身份范围 |
| 详情 | SPD GET /api/v1/drug-catalog/{drugId}/detail | Controller 未接收供应商范围；不能直接转发任意药品 ID |
| 统计 | SPD GET /api/v1/drug-catalog/stats | 全量统计，本期不复用；如需展示必须补同范围聚合 |
| 字典候选 | SPD distinct-dosage-forms、distinct-special-flags、distinct-product-categories | 需核验字段来源及供应范围；不得在 MCP 写死选项 |
| 供应关系 | SPD supplier_drug / SupplierDrugRepository | 可作为范围依据，需核对合作状态与配送关系状态的业务口径 |
| 授权 | SPD JwtTokenProvider 为自身用户签发 JWT | 未发现计划中的 McpDelegation 接入实现；CG JWT 不可直接冒用 |

进一步核对：DrugCatalogService.listDrugs 将 supplierId 转为供应商名称，再按 DrugDict.distributorName 查询。供应商不存在时只记录警告，仍以 null 名称调用 search。这不是可接受的供应商身份边界；新接入层须使用稳定 ID 的受权供应关系，并在身份不存在时直接拒绝，不能退化为无范围查询。现阶段未更改原院内接口。

CG 基线 HEAD：a7bad6ad0f9a079802efbe1c31ac5a4f3ee07afb。工作区已有启动修复、文档及其他修改，实施不得覆盖。

## 拟实现契约（尚不可调用）

- CG：GET /api/spd-instances/{instanceId}/drugs（current 从 1 开始，pageSize 有上限）。
- CG：GET /api/spd-instances/{instanceId}/drugs/{drugId}。
- CG：GET /api/spd-instances/{instanceId}/drugs/metadata。
- SPD：受限 /api/v1/integration/mcp 下的身份授权与只读 facade。
- 先验证租户、实例启用状态、用户绑定及授权范围，再发起远程请求；列表 total 与记录使用同一条件；详情猜 ID 越权必须被 SPD 拒绝。
- DTO 字段白名单，不向 MCP 暴露全院库存、患者、其他供应商关系或内部敏感字段。
- 无绑定、未授权、远端故障分别提示；不能把接口失败当作空目录。

## 下一步及待确认

用户补充：优先调整 MCP 端口，为 SPD-Z 保留原端口；允许新建 `testMCP` 测试用户及对应 SPD 名单记录。已调整 MCP 本地默认端口和 `.env` 为 18080，Vite 代理同步调整；Docker 内部端口保持 8080。测试用户及 SPD 绑定尚未创建。

1. 核实 SPD-Z 本机运行地址。源码默认 8080，与本地 MCP 冲突；Docker 当前列表没有 SPD-Z 服务，不能据此断言 SPD-Z 未运行。
2. 确认联调用户与 SPD 名单 ID，或由用户通过绑定配置界面选择。
3. 告知 SPD-Z 拟修改的完整清单与认证协议后实施；不修改原审批和药品规则。
4. 完成受限接口后接入 MCP 页面，并验证分页、空数据、跨供应商详情、字典来源及切换实例缓存。

## 验收状态

尚未实现远程药品接口或页面，尚未执行双端药品真实联调；当前成果是范围收敛、代码核对与安全缺口定位。
