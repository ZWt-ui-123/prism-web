import {defineConfig,type Plugin} from 'vite';
import react from '@vitejs/plugin-react';
import {readFileSync,writeFileSync,unlinkSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';

// 分享网关会拒绝带 Origin 的模块脚本请求，因此公网产物使用经典 IIFE；
// CSS 内联到 HTML，避免首屏子资源早于分享 Cookie 就绪而收到 403。
function shareGatewayBuild():Plugin{
  return {
    name:'share-gateway-build',
    apply:'build',
    enforce:'post',
    closeBundle(){
      const dist=resolve(process.cwd(),'dist');
      const htmlPath=resolve(dist,'index.html');
      if(!existsSync(htmlPath))return;
      let html=readFileSync(htmlPath,'utf8');
      for(const match of [...html.matchAll(/<link\b[^>]+href=["']([^"']+\.css)["'][^>]*>/g)]){
        const [tag,href]=match;
        const file=resolve(dist,href.replace(/^\/+/,''));
        if(!existsSync(file))continue;
        const css=readFileSync(file,'utf8').replace(/<\/style/gi,'<\\/style');
        html=html.replace(tag,'<style>'+css+'</style>');
        unlinkSync(file);
      }
      html=html.replace(/<script\b([^>]*)>/g,(tag,attrs:string)=>{
        if(!/type=["']module["']/.test(attrs))return tag;
        let next=attrs.replace(/\s+type=["']module["']/,'').replace(/\s+crossorigin(?:=["'][^"']*["'])?/,'');
        if(!/\s+defer\b/.test(next))next+=' defer';
        return '<script'+next+'>';
      });
      writeFileSync(htmlPath,html,'utf8');
    }
  };
}

export default defineConfig({
  plugins:[react(),shareGatewayBuild()],
  build:{modulePreload:false,rollupOptions:{output:{format:'iife',inlineDynamicImports:true}}},
  server:{host:'127.0.0.1',port:5178,strictPort:true,proxy:{'/api':'http://127.0.0.1:4318'}}
});
