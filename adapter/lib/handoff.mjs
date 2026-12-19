import { posix } from 'node:path';

const escapeHtml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

// Validate the decoded query values before any lookup. Never normalize away traversal
// or read the selected files: a gateway path is not a grant of filesystem access.
function validPath(file) {
  return posix.isAbsolute(file) && !/\p{Cc}/u.test(file)
    && file.slice(1).split('/').every(part => part && part !== '.' && part !== '..');
}

function page(body) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="referrer" content="no-referrer"><title>交给 Cindy</title>
<style>
:root{--bg:#f2f2ee;--card:#fbfbf8;--line:#deded7;--text:#1d1d1b;--muted:#656560;--btn:#ecebe6;--on:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#131515;--card:#1a1b1d;--line:#393b3e;--text:#ececea;--muted:#aaacae;--btn:#292b2d;--on:#131515}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;background:var(--bg);color:var(--text);
  font:14px/1.6 -apple-system,BlinkMacSystemFont,"Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif}
main{margin:auto;width:min(480px,94vw);padding:clamp(16px,5vw,28px);border:1px solid var(--line);border-radius:20px;background:var(--card)}
h1{margin:0;font-size:21px;font-weight:600}
p,small,code{color:var(--muted);font-size:13px}
p{margin:6px 0 0}
#files{margin:18px 0;display:grid;gap:8px;max-height:40vh;overflow:auto}
label{display:flex;align-items:center;gap:10px;padding:12px;border:1px solid var(--line);border-radius:12px;overflow-wrap:anywhere}
label:has(input:not([hidden])){cursor:pointer}
label:has(:checked){border-color:var(--muted)}
input{margin:0;accent-color:var(--text)}
strong,small,code{display:block;white-space:pre-wrap}
strong{font-size:16px}
.actions{display:flex;gap:8px;flex-wrap:wrap}
button,a{flex:1 0 9em;padding:11px 8px;border:0;border-radius:999px;font:inherit;font-weight:600;cursor:pointer;text-align:center}
button{background:var(--btn);color:inherit}
a{display:block;margin-top:10px;text-decoration:none;background:var(--text);color:var(--on)}
button:hover,a:hover{opacity:.85}
textarea{width:100%;margin-top:8px;padding:8px;font:inherit}
#status:empty{margin:0}
</style></head><body><main>${body}</main></body></html>`;
}

// Keep untrusted filenames out of JavaScript, including the clipboard fallback for
// non-secure fnOS desktops where navigator.clipboard is unavailable.
const actions = `<script>
const $ = id => document.getElementById(id);
const selected = () => document.querySelector('input:checked').value;
async function copy(text, message) {
  const manual = $('manual');
  manual.hidden = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    manual.value = text;
    manual.hidden = false;
    manual.select();
    try { manual.hidden = document.execCommand('copy'); } catch {}
    if (!manual.hidden) {
      $('status').textContent = '浏览器未允许自动复制，请手动复制下方内容。';
      return;
    }
  }
  $('status').textContent = message;
}
$('files').onchange = () => {
  $('manual').hidden = true;
  $('status').textContent = '';
};
$('path').onclick = () => copy(selected(), '已复制文件路径。');
$('prompt').onclick = () => copy('请阅读并概括这个文件的内容：' + JSON.stringify(selected()), '已复制提示词，请在新对话中粘贴。');
$('open').onclick = () => {
  try { sessionStorage.setItem('cindy_fnos_handoff_path', selected()); } catch {}
};
</script>`;

/** Optional pathLabelResolver(absolutePath) returns a display string or a promise. */
export async function handoffPage(prefix, paths, pathLabelResolver) {
  if (!paths.length || !paths.every(validPath)) {
    return { status: 400, html: page(`<h1>文件路径无效</h1>
      <p>请在飞牛文件管理器中重新选择文件，右键点击「打开方式 → 交给 Cindy」。</p>`) };
  }
  const multiple = paths.length > 1;
  const files = await Promise.all(paths.map(async (file, index) => {
    let label;
    try { label = await pathLabelResolver?.(file); } catch { /* The original path is sufficient. */ }
    const display = typeof label === 'string' && label && label !== file ? `<small>${escapeHtml(label)}</small>` : '';
    const raw = escapeHtml(file);
    return `<label><input type="radio" name="file" value="${raw}"${index === 0 ? ' checked' : ''}${multiple ? '' : ' hidden'}>
      <span><strong>${escapeHtml(posix.basename(file))}</strong>${display}<code>${raw}</code></span></label>`;
  }));
  return { status: 200, html: page(`<h1>交给 Cindy</h1>
    ${multiple ? `<p>共 ${paths.length} 个文件，请选择一个文件继续。</p>` : ''}
    <p>复制路径或提示词，打开 Cindy 后粘贴到新对话。若无法读取，请在对话中选择文件并授权。</p>
    <div id="files">${files.join('')}</div>
    <div class="actions"><button id="path">复制文件路径</button><button id="prompt">复制提示词</button></div>
    <p id="status" role="status"></p><textarea id="manual" aria-label="手动复制内容" readonly hidden></textarea>
    <a id="open" href="${escapeHtml(prefix)}/#/cc-agent/new">在 Cindy 中打开</a>${actions}`) };
}
