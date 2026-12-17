import http from 'node:http';
import fs from 'node:fs';
// 仅供本轮验收进程使用：原医院地址和绑定保持不变，本机同一医院请求送至新版临时服务。
const server=http.createServer((request,response)=>{
 let source;try{source=new URL(request.url);}catch{response.writeHead(400).end();return;}
 if(!['127.0.0.1','localhost'].includes(source.hostname)||source.port!=='8080'||!source.pathname.startsWith('/api/v1/integration/mcp/')){response.writeHead(403).end();return;}
 const upstream=http.request({hostname:'127.0.0.1',port:28080,path:source.pathname+source.search,method:request.method,headers:{...request.headers,host:'127.0.0.1:28080'}},remote=>{response.writeHead(remote.statusCode,remote.headers);remote.pipe(response);});
 upstream.on('error',()=>{if(!response.headersSent)response.writeHead(502);response.end();});request.pipe(upstream);
});
server.listen(0,'127.0.0.1',()=>fs.writeFileSync('output/admin-catalog-live-proxy.json',JSON.stringify({pid:process.pid,port:server.address().port,temporary:true})));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>process.exit(0)));
