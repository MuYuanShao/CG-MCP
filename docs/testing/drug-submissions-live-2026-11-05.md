# 第二轮提交链路真实联调阶段记录

## 环境及权限

MCP V32、SPD V206迁移成功。仅testMCP用户1003新增drug_submitter角色及drugs:submit，SPD subject(client=cg-mcp-local,tenant=1,user=1003,supplier=23)显式can_submit=true。其他用户未批量获得写权限。

## 真实结果

- tests/integration/drug_submissions_live.mjs的12项检查通过：显式权限、真实创建、accepted/PENDING区分、同键同正文复用、同键不同正文409、原键查询、浏览器supplierId覆写400及不残留记录、原SPD业务字典校验失败400及占号回滚404、并发同键同正文返回同一receipt、本人列表回查。
- 同一供应商23的另一个真实用户1002临时只读绑定验证：列表不含testMCP提交、按id及key均404；临时双端绑定在finally清理。脚本drug_submission_owner_boundary.ps1/mjs；数据库密码只通过环境变量提供。
- tests/integration/drug_submissions_browser.mjs真实页面提交成功，历史显示PENDING；资料锁定。刷新后原提交号保留，按原键核实成功，POST计数严格为1。
- 仅对外部测试待审23通过真实SPD审批接口逐步确认taskId/decisionVersion完成流程；applicant_id=mcp_0cf0bb3a26f22a8df070a232，未冒用管理员申请人。MCP回查businessStatus=IMPORTED、formalDrugId=52、accepted=true。
- 暂时关闭SPD can_submit后，已有MCP会话提交403，原键查询404无残留；finally恢复testMCP的测试写权限。
- 首轮drug_readonly_extended.ps1的13项真实检查及浏览器回归通过，临时第二实例自动清理。

## 数据留存

本轮运行创建明确非临床的外部待审21、22、23、24，以及页面待审25；23已纳入正式目录52，其余保持测试待审。正常审批不等同于自动建立供应关系，本轮未为52额外添加供药关系，首轮供应目录仍4条。
output/drug-submission-live-evidence.json和drug-submission-browser-evidence.json仅记录测试提交号、receipt/pending引用及检查名称，不含登录凭证或token。重新运行真实创建脚本会产生新测试申请，应按需执行，不作为无副作用单元测试。

## 尚未完成

退回重提、补充历史、结果待核实的真实传输故障窗口，以及完整特殊通道/附件表单尚未验收。当前不能宣布整个第二轮完成。
本阶段没有为真实联调修改生产代码，无需再次重启。
