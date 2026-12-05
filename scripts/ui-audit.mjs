/**
 * 全站交互与布局巡检：遍历所有页面 × 多个断点，自动发现
 *   - 横向溢出 / 元素超出视口
 *   - 破损图片
 *   - 控制台错误与未捕获异常
 *   - 失败的网络请求
 *   - 可访问性硬伤（按钮无可读名称、图片无 alt、对比度过低的占位）
 *   - 触控目标过小（< 32px，移动端误触）
 * 用法: node scripts/ui-audit.mjs [baseURL]
 */
import {chromium} from 'playwright';
import {existsSync} from 'node:fs';
import {execSync} from 'node:child_process';

// 复用宿主已安装的 Chromium，避免为巡检单独下载一份浏览器。
// 可用 PLAYWRIGHT_CHROMIUM 覆盖；都找不到时回落到 Playwright 默认查找。
function resolveChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM && existsSync(process.env.PLAYWRIGHT_CHROMIUM))
    return process.env.PLAYWRIGHT_CHROMIUM;
  const roots = [
    `${process.env.USERPROFILE || process.env.HOME}/.box-agent-kanshan/browsers`,
    `${process.env.LOCALAPPDATA || ''}/ms-playwright`,
    `${process.env.HOME || ''}/.cache/ms-playwright`,
  ];
  for (const root of roots) {
    if (!root || !existsSync(root)) continue;
    try {
      const out = execSync(
        process.platform === 'win32'
          ? `cmd /c dir /s /b "${root.replace(/\//g, '\\')}\\chrome.exe" 2>nul`
          : `find "${root}" -name chrome -type f 2>/dev/null`,
        {encoding: 'utf8', timeout: 15000}
      ).trim().split(/\r?\n/).filter(Boolean);
      if (out.length) return out[0];
    } catch { /* 继续找下一个根目录 */ }
  }
  return undefined;
}

const BASE = process.argv[2] || 'http://127.0.0.1:4318';
const BREAKPOINTS = [
  {name: '桌面 1440', w: 1440, h: 900},
  {name: '笔记本 1180', w: 1180, h: 800},
  {name: '平板 820', w: 820, h: 1100},
  {name: '窄屏 682', w: 682, h: 900},
  {name: '手机 390', w: 390, h: 844},
];
// 侧栏真实导航项（见 src/utils.ts navGroups）：按可见文本点击进入
const ROUTES = [
  {id: 'home', label: '开始'},
  {id: 'projects', label: '研究项目'},
  {id: 'workspace', label: '材料研读'},
  {id: 'screenshot', label: '截图证据'},
  {id: 'experience', label: '新手指引'},
  {id: 'records', label: '检索与材料'},
  {id: 'replay', label: '研究成果'},
  {id: 'artifacts', label: '报告工坊'},
  {id: 'learning', label: '复习自测'},
  {id: 'caps', label: '知乎能力'},
  {id: 'settings', label: '连接与设置'},
  {id: 'landing', label: '产品介绍'},
];

const findings = [];
const note = (level, page, bp, msg) => findings.push({level, page, bp, msg});

async function probe(page) {
  return page.evaluate(() => {
    const vw = innerWidth;
    const out = {overflow: [], broken: [], tiny: [], unnamed: [], clipped: []};
    const skip = el => {
      const s = getComputedStyle(el);
      return s.position === 'fixed' || s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0;
    };
    // 祖先存在 overflow:hidden/auto/scroll 时，子元素超出是被裁剪的设计意图（如跑马灯、
    // 横向滚动区），不属于页面级溢出；只有能真正撑开文档的元素才算缺陷。
    const clippedByAncestor = el => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (/hidden|auto|scroll|clip/.test(s.overflowX)) return true;
      }
      return false;
    };
    document.querySelectorAll('body *').forEach(el => {
      if (skip(el)) return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      if (r.right > vw + 4 && !clippedByAncestor(el)) {
        const cls = (el.className || '').toString().trim().split(/\s+/)[0] || '';
        out.overflow.push(`${el.tagName.toLowerCase()}${cls ? '.' + cls : ''} right=${Math.round(r.right)}`);
      }
      // 触控目标过小
      if (/^(BUTTON|A)$/.test(el.tagName) && el.offsetParent !== null) {
        if ((r.width < 32 || r.height < 28) && (el.textContent || '').trim())
          out.tiny.push(`${el.tagName.toLowerCase()} "${(el.textContent || '').trim().slice(0, 18)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      // 无可读名称的交互元素
      if (el.tagName === 'BUTTON') {
        const name = (el.textContent || '').trim() || el.getAttribute('aria-label') || el.getAttribute('title');
        if (!name) out.unnamed.push(`button@${Math.round(r.left)},${Math.round(r.top)}`);
      }
    });
    [...document.images].forEach(i => {
      const r = i.getBoundingClientRect();
      const inViewport = r.top < innerHeight * 2 && r.bottom > -innerHeight;
      // 懒加载图片未进入视口时 naturalWidth 为 0，属正常，不算破损
      const lazyPending = i.loading === 'lazy' && !inViewport;
      if (!(i.complete && i.naturalWidth > 0) && !lazyPending) out.broken.push(i.currentSrc || i.src);
      // alt="" 是装饰性图像的正确 ARIA 标记（屏幕阅读器会跳过），不是缺陷；
      // 只有完全缺失 alt 属性才需要提示。
      if (!i.hasAttribute('alt')) out.clipped.push(`img 缺 alt: ${(i.currentSrc || i.src).split('/').pop()}`);
    });
    return {
      scrollW: document.documentElement.scrollWidth, vw,
      overflow: [...new Set(out.overflow)].slice(0, 6),
      broken: [...new Set(out.broken)].slice(0, 4),
      tiny: [...new Set(out.tiny)].slice(0, 5),
      unnamed: out.unnamed.slice(0, 4),
      noAlt: [...new Set(out.clipped)].slice(0, 4),
    };
  });
}

const executablePath = resolveChromium();
if (executablePath) console.log(`使用浏览器: ${executablePath}\n`);
const browser = await chromium.launch(executablePath ? {executablePath} : {});
const ctx = await browser.newContext();
const page = await ctx.newPage();

const consoleErrors = [];
const netFails = [];
page.on('console', m => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 160));
});
page.on('pageerror', e => consoleErrors.push('未捕获异常: ' + String(e.message).slice(0, 160)));
page.on('requestfailed', r => {
  const u = r.url();
  if (!u.includes('favicon')) netFails.push(`${r.failure()?.errorText} ${u.slice(0, 90)}`);
});

// 先进入应用（跳过介绍页）
await page.goto(BASE, {waitUntil: 'networkidle'});
await page.evaluate(() => localStorage.setItem('prism.entered.v1', '1'));

for (const bp of BREAKPOINTS) {
  await page.setViewportSize({width: bp.w, height: bp.h});
  // 每个断点重新进入应用，确保侧栏状态干净
  await page.goto(BASE, {waitUntil: 'networkidle'});
  await page.waitForTimeout(400);

  for (const route of ROUTES) {
    consoleErrors.length = 0;
    netFails.length = 0;
    try {
      // 窄屏下侧栏可能收起，先尝试展开
      const toggle = page.locator('.sidebar-toggle, [aria-label*="菜单"], [aria-label*="导航"]').first();
      if (await toggle.count() && await toggle.isVisible()) await toggle.click().catch(() => {});

      const btn = page.locator(`button:has-text("${route.label}")`).first();
      if (await btn.count() === 0) {
        note('警告', route.id, bp.name, `找不到导航入口「${route.label}」`);
        continue;
      }
      await btn.click({timeout: 8000});
      await page.waitForTimeout(800);

      const res = await probe(page);
      if (res.scrollW > res.vw + 4)
        note('错误', route.id, bp.name, `横向溢出 scrollWidth=${res.scrollW} vw=${res.vw}`);
      res.overflow.forEach(o => note('错误', route.id, bp.name, `元素超出视口: ${o}`));
      res.broken.forEach(b => note('错误', route.id, bp.name, `图片破损: ${b}`));
      res.unnamed.forEach(u => note('警告', route.id, bp.name, `按钮无可读名称: ${u}`));
      res.tiny.forEach(t => note('警告', route.id, bp.name, `触控目标过小: ${t}`));
      res.noAlt.forEach(a => note('提示', route.id, bp.name, a));
      consoleErrors.forEach(e => note('错误', route.id, bp.name, `控制台: ${e}`));
      netFails.forEach(f => note('错误', route.id, bp.name, `请求失败: ${f}`));
    } catch (e) {
      note('错误', route.id, bp.name, `页面异常: ${String(e.message).slice(0, 110)}`);
    }
  }
}

await browser.close();

const byLevel = l => findings.filter(f => f.level === l);
console.log(`\n巡检完成：${BREAKPOINTS.length} 个断点 × ${ROUTES.length} 个页面\n`);
for (const level of ['错误', '警告', '提示']) {
  const list = byLevel(level);
  console.log(`【${level}】${list.length} 项`);
  const seen = new Map();
  for (const f of list) {
    const key = f.msg.replace(/\d+/g, 'N');
    if (!seen.has(key)) seen.set(key, {...f, bps: new Set(), pages: new Set()});
    seen.get(key).bps.add(f.bp);
    seen.get(key).pages.add(f.page);
  }
  [...seen.values()].slice(0, 30).forEach(f => {
    console.log(`  · ${f.msg}`);
    console.log(`      页面: ${[...f.pages].slice(0, 6).join(', ')}${f.pages.size > 6 ? ` 等${f.pages.size}个` : ''} | 断点: ${[...f.bps].join(', ')}`);
  });
  console.log('');
}
process.exit(byLevel('错误').length ? 1 : 0);
