/**
 * 清理 Vite 增量构建留下的旧哈希产物。
 *
 * 不能只保留 index.html 直接引用的文件：页面级 import() 生成的 chunk 只在
 * 入口 JS 中出现，CSS 引用的图片/字体也不会出现在 HTML 中。这里从入口出发，
 * 递归遍历 JS import、HTML preload 与 CSS url，保留完整资源依赖图。
 */
import {readdirSync, readFileSync, statSync, unlinkSync} from 'node:fs';
import {dirname, join, resolve, posix} from 'node:path';
import {fileURLToPath} from 'node:url';

function pruneDist(dist) {
  const htmlPath = join(dist, 'index.html');
  const assetsDir = join(dist, 'assets');

  try {
    const html = readFileSync(htmlPath, 'utf8');
    const referenced = new Set();
    const pending = [];

    function assetPath(value, importer = 'index.html') {
      if (!value || /^(?:data:|https?:|\/\/|#)/i.test(value)) return null;
      const raw = value.split(/[?#]/, 1)[0];
      if (!raw) return null;
      let clean;
      try { clean = decodeURIComponent(raw); } catch { clean = raw; }
      if (!clean || /^(?:data:|https?:|\/\/|#)/i.test(clean)) return null;
      const relative = clean.startsWith('/')
        ? clean.slice(1)
        : clean.startsWith('assets/')
          ? clean
          : posix.normalize(posix.join(posix.dirname(importer), clean));
      return relative.startsWith('assets/') ? relative : null;
    }

    function enqueue(value, importer) {
      const relative = assetPath(value, importer);
      if (!relative || referenced.has(relative)) return;
      // 构建产物缺失时立即失败，绝不靠删除其它文件掩盖不完整的依赖图。
      const file = join(dist, relative);
      if (!statSync(file, {throwIfNoEntry: false})?.isFile()) {
        throw new Error(`构建依赖缺失：${relative}（由 ${importer} 引用）`);
      }
      referenced.add(relative);
      pending.push({relative, file});
    }

    for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) enqueue(match[1]);

    for (let i = 0; i < pending.length; i++) {
      const {relative, file} = pending[i];
      const source = readFileSync(file, 'utf8');
      if (relative.endsWith('.js')) {
        // 同时覆盖静态 import、动态 import()、CSS import 与 Vite 的依赖预加载数组。
        for (const match of source.matchAll(/["']([^"'\r\n]+\.(?:js|css))["']/g)) enqueue(match[1], relative);
      } else if (relative.endsWith('.css')) {
        for (const match of source.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) enqueue(match[1], relative);
      }
    }

    let removed = 0;
    for (const name of readdirSync(assetsDir)) {
      const file = join(assetsDir, name);
      if (!statSync(file).isFile()) continue;
      if (referenced.has('assets/' + name)) continue;
      unlinkSync(file);
      removed++;
    }
    console.log(`[dist] 保留 ${referenced.size} 个依赖产物，清理 ${removed} 个旧产物。`);
  } catch (e) {
    if (e?.code !== 'ENOENT') throw e;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  pruneDist(join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'dist'));
}

export {pruneDist};
