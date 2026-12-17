# 资料查看与变更历史验收

本阶段完成原计划“变更补充与历史”中的资料查看和前后申请对比。已有驳回后重新申请流程继续复用；没有新增待审期间编辑接口，也没有允许供应商覆盖已准入正式目录。

## 实现

- 本人提交记录增加“查看资料与历史”，读取SPD已有本人draft/history接口。
- 显示10个白名单字段、真实业务状态、待审及正式目录引用。
- 按SPD返回的parentSubmissionId/supersededBy查看上一次及后续申请，每次仍由SPD校验本人归属。
- 当前申请与上一次申请逐字段对比，变化行明确标识；原申请读取失败显示待核实，不把失败当成字段相同。零值正常展示。
- 显示SPD真实提交历史与驳回意见，可刷新资料和状态、关闭查看。查询缓存包含医院实例、当前用户与申请ID。

这些是SPD当前保存的各申请资料，不是不可变的提交快照；当前状态也不解释为历史时间点的审批状态。页面只读，不增删改SPD业务数据。

## 修改文件

- 新增app/components/drugremote/SubmissionReview.tsx及SubmissionReview.test.tsx。
- 修改DrugSubmissions.tsx，接入资料和历史查看；services/drugSubmissions.ts补齐已有返回字段purchaseCategory/purchaseUnit类型。
- 新增tests/integration/drug_submission_review_browser.mjs。

未修改SPD源码、数据库、启动类或运行配置。开发前端热更新可使用，后端无需重启。

## 验证结果

6个前端测试通过：3个资料查看边界测试及3个原提交/只读/不确定重提回归。TypeScript及Vite生产构建通过；构建仍有大于500kB分包提示，不影响本次构建成功。

真实浏览器16项检查通过，使用已有测试申请父待审25与子待审27，没有新建资料：10个字段对比与真实SPD接口返回一致，真实规格变更突出显示，上一次与后续申请双向跳转正常，查看区无可编辑字段，全程业务写请求0次。

证据：output/drug-submission-review-evidence.json、output/drug-submission-review.png。测试不保存登录令牌或会话cookie。

本阶段验收完成。特殊引进通道、待审期间补充、不可变快照等能力不在本阶段实现范围，后续需按SPD实际业务契约另行核对。
