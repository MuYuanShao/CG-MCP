import {createServer} from 'vite';
import {spawn} from 'node:child_process';
import net from 'node:net';
// 只为浏览器交互测试启动随机端口，进程结束即关闭；业务API由测试显式隔离。
let server;
try{
 const probe=net.createServer();await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(0,'127.0.0.1',resolve);});const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
 server=await createServer({server:{host:'127.0.0.1',port,strictPort:true,open:false,hmr:false,watch:{ignored:['**/output/**','**/server/target/**']}}});await server.listen();
 const address=server.httpServer.address();
 const child=spawn(process.execPath,['node_modules/@playwright/test/cli.js','test','-c','tests/playwright.master.config.ts'],{stdio:'inherit',windowsHide:true,env:{...process.env,MCP_MASTER_UI_URL:`http://127.0.0.1:${address.port}`}});
 process.exitCode=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',code=>resolve(code??1));});
}finally{if(server)await server.close();}
