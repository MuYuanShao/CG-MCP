# SPD-Z 药品接入的医院与供应商身份关联

医院档案、SPD-Z 接入实例和供应商名单是不同身份。MCP 供应商 ID 与 SPD-Z 供应商 ID 可以不同，必须由管理员核实后显式关联；不能按名称自动匹配，更不能因此扩大药品或账号授权。

## 管理入口和接口

管理员进入“药品目录 → 药品接入配置与用户绑定 → 配置医院 → 医院与供应商主数据关联”。先在医院管理、供应商管理创建本租户有效档案，再选择 MCP 医院、MCP 供应商并填写 SPD-Z 名单数据库 ID。用户身份绑定及 SPD-Z 的签名授权仍单独维护。

`GET /api/spd-instances/{instanceId}/drug-master-links` 返回当前医院、供应商编码映射、账号对应链及本租户启用的医院/供应商选项。

`PUT` 同一路径，请求示例（数字仅为本机已确认的记录，不是部署默认值）：

```json
{"hospitalId":9002,"localSupplierId":1,"remoteSupplierId":23}
```

两接口要求 `integration:manage`，按当前租户验证实例。保存锁定实例及有效本地主数据，映射和增量合作医院关系在同一事务内落库。重复保存幂等；不同映射返回 409，不自动改绑历史业务。一个医院在同一租户只能关联一个药品实例；一个实例内本地和远端供应商一一对应。记录保存操作者和创建时间。

V39 新增 `spd_drug_hospital_mapping` 和 `spd_drug_supplier_mapping`，不预置医院、供应商、证件或用户业务数据。新增合作关系用 `INSERT IGNORE`，不删除已有合作医院。

## 授权和停用

授权医院选项优先显示关联医院档案名称。已关联医院被停用或删除后，逐请求关闭药品读取、采购、申报、合同上传/下载和导出路径；操作回查不再返回该医院的旧记录。恢复启用后，原有双端授权仍有效时恢复访问。尚未建立映射的旧实例保留既有授权行为，避免把迁移等同新增或撤销业务授权。

映射本身不创建 `spd_drug_subject_binding`，也不创建 SPD-Z 的 `mcp_external_subject` 或 `supplier_drug`。新增账号仍须在双方配置准确的名单绑定；已有映射可回查该账号对应的本地供应商。

## 2026-11-20 本机落地与边界

- 医院“SPD-Z本机联调医院”，编码 `SPD-Z-LOCAL-DRUGS`，MCP 医院 ID 9002，实例 `spd-z-local-drugs`。
- MCP 用户 testMCP（1003）→ MCP 供应商 testMCP（1）→ SPD-Z 供应商 testMCP（23），合作医院关系已回读。
- 经用户授权，只为 9 个既有测试药品缺失的 7 份注册批件、8 份合同上传明确标注“仅供联调、无效证件”的样张，未覆盖已有资料。样张及日期用于本机联调，不构成正式资质。合同由 testMCP 正常上传并回查、下载。
- 9 个药品的资质预检均通过。YP00046～YP00049 原本停用，仍禁止新采购；启用的 YP00068、YP00070、YP00071、YP00072、YP00074 可继续本机正常采购。资料预检通过不能代替启停状态校验。
- YP00068 实单完成正常新建、动态审批、发送、MCP 页面接单及发货，SPD-Z 回读 SHIPPED。本次没有生成入库库存；仅按随机标记清理本次单据，审批操作审计保留。

复验脚本：`tests/integration/drug_hospital_master_browser.mjs`。仅供已准备上述本机数据的环境，使用临时 MCP 后端 18081 和构建预览 18173，不能指向生产环境。结果见 `output/hospital-master-browser-20261120.json`、`output/hospital-master-readiness-20261120.json` 和 `output/hospital-supply-review-20261120.json`。

新代码在日常 MCP 后端重启后生效，前端刷新即可；本轮没有改动 SPD-Z 启动代码或 SPD-PR。

## 重启后的日常服务复验（2026-11-20 下午）

用户重启 MCP 后，在日常 17173/18080 和 SPD-Z 5173/8080 上复验上述映射、停用拦截与恢复。原账号 testMCP 和既有启用药品 YP00068 已完整通过正常采购/动态审批、接单发货、院方到货登记及实码验收入库、MCP 验收回查、库存 1→0 和院方退货回查。退货后原采购验收数量不变，追溯查询更新 BACK_SUPPLIER；重复扫码被拒绝，供应商响应不含实码或院内库位。

复验命令：`node tests/integration/drug_hospital_master_browser.mjs --daily --lifecycle`，仅限已确认的本机测试环境。该模式复用日常服务，不启动或占用新的前后端端口。新增生命周期辅助脚本 `drug_existing_hospital_lifecycle.mjs` 按独立随机标记清理本轮订单/验收/退货/批次/码，并精确恢复本轮入库自动更新的供货价格统计；检测到并发变更时禁止覆盖。原药品、供应关系、证照、合同及库存等记录指纹一致，业务操作审计保留。

新增 SPD-Z 防护：退货扫码必须满足退货单 drugId 和实码 drugId 均明确且相等。错品规或任一方缺少身份，在写实码状态、退货明细、库存及状态日志前拒绝；不按药名猜测。这项修复已在独立 MySQL 库完成先复现后验证，4 项新增回归及9项相关回归通过。日常 trace-service 需再次重启加载该新增防护，MCP 无需再重启。

最终证据：`output/hospital-daily-final-20261120.json`、`output/hospital-daily-lifecycle-20261120.json` 和 `output/hospital-daily-service-ports-20261120.json`。本轮未实现供应商退货签收写回，未扩大到真实外部核验或独立医院上线验收。

2026-11-20 15:17，用户重启 trace-service 后，已在日常 8080 验证新增品规防护生效。命令 `node tests/integration/drug_hospital_master_browser.mjs --daily --lifecycle --return-scan-guards` 使用本轮正常创建的测试码/退货单构造三种负向身份条件，全部按新错误信息拒绝，库存、实码状态及退货明细未变。身份恢复后正常出库、库存1→0及MCP回查通过，全部测试数据已清理，原有记录及供货统计指纹一致。当前无需再重启服务；下一项仍为MCP供应商退货签收写回。
