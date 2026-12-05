import React,{useState,useEffect,useRef,useCallback} from 'react';
import {createPortal} from 'react-dom';
import {X,MessageCircle,Plus,Minus,RotateCcw,PawPrint} from 'lucide-react';

const CLIPS = {
  idle: '/mascot/idle.gif',
  wave: '/mascot/wave.gif',
  sway: '/mascot/sway.gif',
  sleep: '/mascot/sleep.gif',
  dribble: '/mascot/dribble.gif',
  computer: '/mascot/computer.gif'
} as const;
type Clip = keyof typeof CLIPS;

const LINES: Record<Clip, string[]> = {
  idle: ['有什么想弄清楚的？', '先从一个问题开始。', '材料攒够了，就能看得更清。'],
  wave: ['在的，随时可以开始。', '需要我帮你把材料理一理吗？'],
  sway: ['观点不一样，往往是条件不一样。'],
  sleep: ['……嗯？我醒着呢。', '慢慢来，不用急着下结论。'],
  dribble: ['材料多的时候，一条条来。'],
  computer: ['正在检索，稍等一下。']
};

const BASE = 132;
const SCALE_MIN = 0.55;
const SCALE_MAX = 2.0;
const STORE_KEY = 'prism:mascot';
const MIN_KEY = 'prism:mascot:min';
const POS_KEY = 'prism:mascot:pos';
const SCALE_KEY = 'prism:mascot:scale';

type Props = { busy: boolean };

const pick = (list: string[]) => list[Math.floor(Math.random() * list.length)];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const Mascot = React.memo(function Mascot({ busy }: Props) {
  // off = 在设置页关闭；min = 收起到角落（可点回来）
  const [hidden, setHidden] = useState(() => localStorage.getItem(STORE_KEY) === 'off');
  const [minimized, setMinimized] = useState(() => localStorage.getItem(MIN_KEY) === '1');
  const [clip, setClip] = useState<Clip>('idle');
  const [bubble, setBubble] = useState('');
  const [scale, setScale] = useState(() => {
    const v = Number(localStorage.getItem(SCALE_KEY));
    return Number.isFinite(v) && v >= SCALE_MIN && v <= SCALE_MAX ? v : 0.9;
  });
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
      return raw && Number.isFinite(raw.x) && Number.isFinite(raw.y) ? raw : { x: 14, y: 14 };
    } catch { return { x: 14, y: 14 }; }
  });
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);
  const moved = useRef(false);
  const posRef = useRef(pos);
  const scaleRef = useRef(scale);
  const origin = useRef({ px: 0, py: 0, sx: 0, sy: 0 });
  const bubbleTimer = useRef<number | null>(null);
  const clipTimer = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement|null>(null);

  const size = Math.round(BASE * scale);

  useEffect(() => {
    const sync = () => {
      setHidden(localStorage.getItem(STORE_KEY) === 'off');
      setMinimized(localStorage.getItem(MIN_KEY) === '1');
    };
    window.addEventListener('prism:mascot-change', sync);
    return () => window.removeEventListener('prism:mascot-change', sync);
  }, []);

  useEffect(() => {
    if (hidden || minimized) return;
    if (busy) {
      setClip('computer');
      setBubble(LINES.computer[0]);
    } else {
      setClip(prev => (prev === 'computer' ? 'idle' : prev));
      setBubble('');
    }
  }, [busy, hidden, minimized]);

  useEffect(() => {
    if (hidden || minimized || busy) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const pool: Clip[] = ['idle', 'sway', 'idle', 'sleep', 'idle'];
      setClip(pool[Math.floor(Math.random() * pool.length)]);
    }, 11000);
    return () => window.clearInterval(timer);
  }, [hidden, minimized, busy]);

  useEffect(() => {
    if (hidden || minimized) return;
    const t = window.setTimeout(() => {
      const run = () => Object.values(CLIPS).forEach(src => { const img = new Image(); img.src = src; });
      if ('requestIdleCallback' in window) (window as unknown as { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(run);
      else run();
    }, 2500);
    return () => window.clearTimeout(t);
  }, [hidden, minimized]);

  const say = useCallback((text: string, ms = 4200) => {
    setBubble(text);
    if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current);
    bubbleTimer.current = window.setTimeout(() => setBubble(''), ms);
  }, []);

  const playOnce = useCallback((next: Clip, ms: number, then: Clip = 'idle') => {
    setClip(next);
    if (clipTimer.current) window.clearTimeout(clipTimer.current);
    clipTimer.current = window.setTimeout(() => setClip(then), ms);
  }, []);

  const applyScale = useCallback((next: number) => {
    const value = clamp(Math.round(next * 100) / 100, SCALE_MIN, SCALE_MAX);
    if (value === scaleRef.current) return;
    scaleRef.current = value;
    setScale(value);
    localStorage.setItem(SCALE_KEY, String(value));
    const limitX = Math.max(4, window.innerWidth - BASE * value - 4);
    const limitY = Math.max(4, window.innerHeight - BASE * value - 4);
    const fixed = {
      x: Math.min(limitX, Math.max(4, posRef.current.x)),
      y: Math.min(limitY, Math.max(4, posRef.current.y))
    };
    posRef.current = fixed;
    setPos(fixed);
    localStorage.setItem(POS_KEY, JSON.stringify(fixed));
  }, []);

  const zoomStep = (delta: number) => applyScale(scaleRef.current + delta);

  // 直接在狗身上滚轮即可缩放（不要求 Ctrl），并用非 passive 监听避免页面跟着滚
  useEffect(() => {
    const node = stageRef.current;
    if (!node || hidden || minimized) return;
    const handler = (e: WheelEvent) => {
      e.preventDefault();
      applyScale(scaleRef.current + (e.deltaY > 0 ? -0.08 : 0.08));
    };
    node.addEventListener('wheel', handler, { passive: false });
    return () => node.removeEventListener('wheel', handler);
  }, [applyScale, hidden, minimized]);

  const onPointerDown = (e: React.PointerEvent) => {
    try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* 合成事件忽略 */ }
    moved.current = false;
    draggingRef.current = true;
    origin.current = { px: e.clientX, py: e.clientY, sx: pos.x, sy: pos.y };
    setDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - origin.current.px;
    const dy = e.clientY - origin.current.py;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved.current = true;
    const next = {
      x: clamp(origin.current.sx - dx, 4, Math.max(4, window.innerWidth - size - 4)),
      y: clamp(origin.current.sy - dy, 4, Math.max(4, window.innerHeight - size - 4))
    };
    posRef.current = next;
    setPos(next);
  };

  const onPointerUp = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    if (moved.current) {
      localStorage.setItem(POS_KEY, JSON.stringify(posRef.current));
      return;
    }
    playOnce('wave', 1600);
    say(pick(LINES.wave));
  };

  const minimize = () => {
    localStorage.setItem(MIN_KEY, '1');
    setMinimized(true);
    window.dispatchEvent(new Event('prism:mascot-change'));
  };

  const restore = () => {
    localStorage.setItem(MIN_KEY, '0');
    setMinimized(false);
    window.dispatchEvent(new Event('prism:mascot-change'));
    playOnce('wave', 1600);
    say('我回来了。');
  };

  if (hidden) return null;

  // 收起状态：留一个可点回来的小按钮，不会「消失后找不到」
  if (minimized) {
    return createPortal(
      <button className="mascot-awake" onClick={restore} title="唤回摆件" aria-label="唤回摆件">
        <PawPrint size={16} />
      </button>,
      document.body
    );
  }

  return createPortal(
    <div
      className={'mascot' + (dragging ? ' dragging' : '')}
      style={{ right: pos.x, bottom: pos.y, ['--ms' as string]: String(scale) }}
      aria-label="页面摆件：一只小狗"
    >
      {bubble && (
        <div className="mascot-bubble" role="status">
          <MessageCircle size={12} />
          <span>{bubble}</span>
        </div>
      )}

      <div
        ref={stageRef}
        className="mascot-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => { playOnce('dribble', 2400); say(pick(LINES.dribble)); }}
        title="拖动可移动 · 滚轮缩放 · 单击打招呼 · 双击运球"
      >
        <span className="mascot-shadow" aria-hidden="true" />
        <img key={clip} src={CLIPS[clip]} alt="" draggable={false} decoding="async" />
      </div>

      <div className="mascot-tools">
        <button className="mascot-tool" onClick={() => zoomStep(-0.1)} disabled={scale <= SCALE_MIN + 0.001} aria-label="缩小" title="缩小"><Minus size={11} /></button>
        <span className="mascot-scale">{Math.round(scale * 100)}%</span>
        <button className="mascot-tool" onClick={() => zoomStep(0.1)} disabled={scale >= SCALE_MAX - 0.001} aria-label="放大" title="放大"><Plus size={11} /></button>
        <button className="mascot-tool" onClick={() => applyScale(1)} aria-label="恢复默认大小" title="恢复默认大小"><RotateCcw size={11} /></button>
        <button className="mascot-tool" onClick={minimize} aria-label="收起到角落" title="收起到角落（可点回）"><X size={11} /></button>
      </div>
    </div>,
    document.body
  );
});
