import React,{useEffect,useRef} from 'react';

/**
 * 介绍页签名视觉：极坐标半调点阵（同心圆点阵，中心留空，边缘衰减）。
 * 性能守则：dpr 上限 1.5、可见性切换停帧、prefers-reduced-motion 只画一帧、
 * 只写 canvas 不碰 DOM 布局，装饰层 pointer-events:none + aria-hidden。
 */
export function HalftoneCanvas({className}:{className?:string}){
  const ref=useRef<HTMLCanvasElement|null>(null);

  useEffect(()=>{
    const canvas=ref.current;
    if(!canvas)return;
    const ctx=canvas.getContext('2d');
    if(!ctx)return;
    let raf=0;
    let running=true;
    let W=0,H=0,last=0;
    const dpr=Math.min(window.devicePixelRatio||1,1.5);
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function resize(){
      const parent=canvas!.parentElement;
      if(!parent)return;
      W=parent.clientWidth;
      H=parent.clientHeight;
      canvas!.width=Math.max(1,Math.round(W*dpr));
      canvas!.height=Math.max(1,Math.round(H*dpr));
      canvas!.style.width=W+'px';
      canvas!.style.height=H+'px';
      ctx!.setTransform(dpr,0,0,dpr,0,0);
    }

    function draw(t:number){
      ctx!.clearRect(0,0,W,H);
      const cx=W/2,cy=H*0.42;
      const minSide=Math.min(W,H);
      const rings=Math.floor(minSide/15)+14;
      const spacing=minSide/rings*0.66;
      const hole=minSide*0.085;
      for(let i=1;i<=rings;i++){
        const r=hole+i*spacing*0.86;
        // 外圈衰减到接近 0 时直接跳过，减少无效绘制
        const falloff=1-Math.min(1,r/(minSide*0.62));
        if(falloff<=0.04)continue;
        const n=Math.max(10,Math.floor(2*Math.PI*r/(spacing*0.82)));
        const rot=t*0.00004*(i%2?1:-1)+i*0.28;
        for(let j=0;j<n;j++){
          const a=rot+j*2*Math.PI/n;
          const x=cx+Math.cos(a)*r;
          const y=cy+Math.sin(a)*r*0.58;
          const rad=Math.max(0.3,0.55+falloff*2.0+Math.sin(t*0.0012+i*0.55+j*0.12)*0.6);
          ctx!.beginPath();
          ctx!.arc(x,y,rad,0,6.2832);
          ctx!.fillStyle=`rgba(45,40,104,${(0.03+falloff*0.22).toFixed(3)})`;
          ctx!.fill();
        }
      }
    }

    function loop(t:number){
      if(!running)return;
      // 30fps 节流：点阵是缓慢呼吸的背景，不需要 60fps
      if(t-last>=33){last=t;draw(t);}
      raf=requestAnimationFrame(loop);
    }

    function start(){if(running)return;running=true;raf=requestAnimationFrame(loop);}
    function stop(){running=false;cancelAnimationFrame(raf);}

    resize();
    const ro=new ResizeObserver(()=>{resize();if(reduced)draw(0);});
    if(canvas.parentElement)ro.observe(canvas.parentElement);
    if(reduced){draw(0);}
    else{start();}
    // 滚出视口即停帧：装饰画布不参与页面主线程的持续绘制
    const io=new IntersectionObserver(entries=>{
      if(entries[0]?.isIntersecting){if(!reduced&&!document.hidden)start();}
      else stop();
    },{threshold:0});
    io.observe(canvas);
    const onVisibility=()=>{if(document.hidden)stop();else if(!reduced)start();};
    document.addEventListener('visibilitychange',onVisibility);
    return()=>{
      stop();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange',onVisibility);
    };
  },[]);

  return <canvas ref={ref} className={className} aria-hidden="true"/>;
}
