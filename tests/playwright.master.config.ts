import {defineConfig} from '@playwright/test';
// 必须由独立端口的验收脚本启动，避免使用用户日常17173服务。
export default defineConfig({testDir:'./e2e',testMatch:'master-data.spec.ts',timeout:30000,workers:1,outputDir:'../output/master-ui-tests',use:{baseURL:process.env.MCP_MASTER_UI_URL,channel:'chrome',headless:true,viewport:{width:1440,height:1000},trace:'retain-on-failure'}});
