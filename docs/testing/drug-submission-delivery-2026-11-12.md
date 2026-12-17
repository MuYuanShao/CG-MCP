# SPD-Z 与 MCP 药品资料提交交付验收

## 操作入口与权限

1. MCP 供应商进入「药品目录」，选择医院后展开「资料提交与本人记录」。填写药品基础资料，提交后保留原提交号。医院接入和供应商身份须在双端绑定，提交、合同上传和导出分别授权。
2. SPD-Z 院方从「我的审批」进入新药申请，按当前任务和审批版本操作。MCP 供应商从本人记录查看驳回，使用「修改后重新申请」生成新申请。原申请、原号和驳回状态保留。
3. 院方最后一步通过后，MCP 可按重提时的原提交号查到「已纳入目录」。正式药品的详情和目录还要求当前供应商有有效供应关系。已绑定并具备对应权限的管理员也按自身授权范围访问。
4. 上传结果待核实时，从药品详情「自身合同附件」按原上传号核实，或在保留原号时选择同一文件重试。批次从「资料提交与本人记录」打开，刷新进度或换会话后可按保存的行和原号继续核对。

## 本机真实验收

| 场景 | 结果 |
| --- | --- |
| 提交响应丢失 | 浏览器丢弃 SPD-Z 已受理的响应。MCP 按原号恢复申请 37，实际提交请求 1 次。 |
| 驳回和修正 | SPD-Z 驳回 37。修改规格后生成关联申请 38，同号同内容重放返回同一个申请 ID。原申请保持驳回状态。 |
| 审批纳入 | 38 完成六步审批，回执显示已纳入，正式药品 ID 54，院内编码 YP00067。临时增加供应关系后可读目录和详情，撤销后返回 404。 |
| 批次中断 | 真实 SPD-Z 拒绝当前测试行后暂停，后续行未发送。换浏览器会话后可读同一批次及原号，旧版本操作返回 409。测试批次已清理。 |
| 合同上传 | 真实接口 17 项通过。同号重试及并发重复上传分别只得到各自一个附件 ID；同号改有效期、文件或药品返回 409，下载内容与样张一致。 |

本次保留两条明确标记为非临床的申请、相应审批记录、正式测试品规 54 和无效样张附件 17、18。临时供应关系已清理。测试使用本机一套 SPD-Z，流程无 SPD-PR 依赖。生产跨院部署及配送状态规则另行验收。

## 复跑

在 MCP 工作区执行。MCP API 使用 18080，前端使用 17173，SPD-Z trace-service 使用 8080，SPD-Z 登录服务使用 8082。MCP 的测试账号凭证来自本机 `.env`。运行审批脚本前在终端设置 `SPD_TEST_ADMIN_PASSWORD`。

```powershell
node tests/integration/drug_submission_lost_response.mjs
node tests/integration/drug_submission_delivery_live.mjs
node tests/integration/drug_batch_preview_browser.mjs --imported-detail --delivery-receipt
node tests/integration/drug_batch_preview_browser.mjs --pause-server-batch
node tests/integration/drug_batch_preview_browser.mjs --restore-server-batch
node tests/integration/drug_contracts_live.mjs
```

首条命令创建新的非临床待审申请，第二条按该次回执进行驳回、修正、审批和临时供应关系检查。审批脚本可以根据同一份证据从已驳回或已重提阶段继续。最后一条会保留两份明确无效的联调附件，分别用于顺序和并发幂等场景。各命令独立运行，按顺序执行。

运行结果见 `output/drug-lost-response-evidence.json`、`output/drug-submission-delivery-evidence.json` 和 `output/drug-contract-live-evidence.json`。
