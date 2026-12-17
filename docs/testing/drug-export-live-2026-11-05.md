# 授权药品目录导出：本机真实验收通过

用户重启两端后，MCP V34与SPD V210均success=1。独立导出权限只授予testMCP（CG用户1003、SPD供应商23），其他用户未批量授权。专用drug_exporter角色只关联drugs:export，仍须已有drugs:read与启用身份绑定；SPD另检查can_export。

## 真实验证结果

| 检查组 | 结果 | 证据 |
| --- | --- | --- |
| 全范围、类别+剂型筛选、空结果、认证、条件长度及文件头 | 14项通过 | output/drug-export-live-evidence.json |
| 初始无权限拒绝、仅本地授权拒绝、启用双端授权成功、已有会话即时撤销SPD权限 | 7项通过 | output/drug-export-authorization-evidence.json |
| 独立测试供应商只见获授权药品，客户端supplierId不能扩大导出范围 | 9项通过 | output/drug-export-boundary-evidence.json |
| 真实浏览器下载、中文文件名、未提交搜索文本不改变已查询条件、筛选及空文件、无重复下载/业务写入 | 9项通过 | output/drug-export-browser-evidence.json |
| 合法签名、nonce重放、筛选篡改、其他供应商身份、过期签名 | 5项通过 | output/drug-export-signature-evidence.json |

所有实际导出XLSX通过独立Python ZIP/XML读取验证：12个白名单字段逐字段等于对应授权查询，行数完整一致，工作表无公式。全范围当前为4条，类别MCP_TEST_ONLY及联调测试剂型筛选为1条，空结果仅保留列头。独立供应商24临时授权药品49，导出只有该1条，不能取得testMCP另外3条。

5000条上限、公式前缀文本、导出权限与读取权限交集及上游伪文件等边界已由此前10个后端测试覆盖，本次没有为上限测试批量制造5001条业务药品。

## 权限与收尾

- MCP专用导出角色当前仅testMCP拥有；SPD can_export=1的接入主体只有1003/供应商23。
- 临时root的MCP绑定0、SPD绑定0、导出角色关联已删；供应商24临时药品关系0。
- 浏览器3次导出请求，全程业务写请求0次，截图output/drug-export-browser-review.png。
- 测试脚本不持久化JWT、cookie或服务间密钥；生成的文件为已授权测试目录资料。
- drug_export_authorization.mjs为首次测试授权设置及验收，已有角色时会主动停止，避免重复授予或覆盖。后续日常验证使用drug_export_live.mjs、drug_export_boundary.mjs、drug_export_browser.mjs及drug_export_signature.mjs。

本轮导出接入验收完成，无需再次重启。testMCP重新登录可取得新增权限，在“药品目录”选择医院后使用“导出授权目录”。本轮没有开放供应商批量导入；已核实现有院内批量导入直接写正式目录，后续若接入必须另走供应商资料准入及幂等受理契约。
