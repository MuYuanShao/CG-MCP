# 双端能力控制：本机真实验收通过

用户重新启动后，SPD trace-service8080、user-service8082与MCP18080正常。MCP开发前端17173起初没有监听，已启动为http://127.0.0.1:17173并保留运行。没有停止数据库、Redis或MinIO，没有迁移或新增授权。

## 真实接口验收

tests/integration/drug_capabilities_live.mjs共9项通过：

- 未认证请求401；真实能力接口200且no-store。
- 四个能力布尔值与真实MCP本地权限及SPD绑定开关的交集一致。
- 同一登录会话中分别关闭can_submit、can_upload_contract和can_export，每次立即返回对应false。
- 关闭源端主体绑定后能力查询403，不返回旧的成功能力。
- 临时另一用户即使源端开关全部开启，也不能取得本地缺少的权限。

原testMCP开关在finally恢复，两端临时root绑定删除。证据output/drug-capabilities-live-evidence.json，不含令牌或密钥。

## 真实浏览器验收

tests/integration/drug_capabilities_browser.mjs共6项通过：

- 真实交集有效时显示合法提交和导出入口。
- 同会话关闭SPD开关并刷新能力后，提交和导出入口移除。
- 合同详情中撤权后无可编辑文件选择器。
- 对测试浏览器单独中断能力请求，原成功缓存不能继续开放提交和导出入口，显示明确错误。
- 恢复网络并手动刷新，合法入口重新显示。
- 全流程业务写请求0次，测试开关恢复。

截图output/drug-capabilities-browser-review.png、output/drug-capabilities-failure-review.png；结果output/drug-capabilities-browser-evidence.json。

## 回归与收尾

新增门控加载后的目录导出真实浏览器9项回归通过，三份工作簿仍逐字段等于授权目录，业务写请求0次。原合同回执、授权列表、认证下载文件SHA256三项只读复测通过。

最终SQL核验：MCP临时root绑定0，SPD临时root绑定0；testMCP的enabled/can_submit/can_upload_contract/can_export均恢复为1。测试没有新增申请或合同，没有扩大现有正式用户授权。

此前SPD8项、MCP4项、前端6项隔离及回归测试、类型检查和生产构建已通过。当前真实运行验收也已通过，本轮完成，无需再重启。

页面位于“药品目录”，选择医院后可看到当前功能授权状态及“刷新可用功能”。能力提示用于页面门控，所有业务请求继续逐次执行原授权校验。
