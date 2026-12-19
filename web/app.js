'use strict';
const $ = id => document.getElementById(id);
let state, selected = [], filter = 'all', kindFilter = 'all', query = '', busy = false, loading = false, rendered = '', toastTimer;
const OFFLINE_FILE_MS = 30000, OFFLINE_TEXT_MS = 600000;
const THEME_KEY = 'linshare-theme';
const CURATED_HUES = [226, 166, 266, 340, 28, 194, 146, 294];
let preferences = {devices:{}, items:{}, hues:{}};

function applyTheme(theme, animate = false) {
 const next = theme === 'dark' ? 'dark' : 'light';
 if (animate) {
  document.documentElement.classList.add('theme-transition');
  setTimeout(() => document.documentElement.classList.remove('theme-transition'), 260);
 }
 document.documentElement.dataset.theme = next;
 const meta = $('themeColorMeta');
 if (meta) meta.setAttribute('content', next === 'dark' ? '#0b0e15' : '#eef2f8');
 const btn = $('themeToggle');
 if (btn) btn.setAttribute('aria-label', next === 'dark' ? '切换浅色模式' : '切换深色模式');
 if (window.Android && typeof Android.setTheme === 'function') Android.setTheme(next === 'dark');
 try { localStorage.setItem(THEME_KEY, next); } catch {}
}
applyTheme(localStorage.getItem(THEME_KEY) || 'light');
if ($('themeToggle')) {
 $('themeToggle').onclick = () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
}

function svgIcon(name) {
 const ns = 'http://www.w3.org/2000/svg';
 const svg = document.createElementNS(ns, 'svg');
 svg.setAttribute('width', '14');
 svg.setAttribute('height', '14');
 svg.setAttribute('viewBox', '0 0 24 24');
 svg.setAttribute('fill', 'none');
 svg.setAttribute('stroke', 'currentColor');
 svg.setAttribute('stroke-width', '2');
 svg.setAttribute('stroke-linecap', 'round');
 svg.setAttribute('stroke-linejoin', 'round');
 svg.setAttribute('aria-hidden', 'true');
 const add = (tag, attrs) => {
  const node = document.createElementNS(ns, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  svg.append(node);
 };
 if (name === 'copy') {
  add('rect', {x:'9', y:'9', width:'13', height:'13', rx:'2'});
  add('path', {d:'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'});
 } else if (name === 'save') {
  add('path', {d:'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'});
  add('polyline', {points:'7 10 12 15 17 10'});
  add('line', {x1:'12', y1:'15', x2:'12', y2:'3'});
 } else if (name === 'pause') {
  add('rect', {x:'6', y:'4', width:'4', height:'16', rx:'1'});
  add('rect', {x:'14', y:'4', width:'4', height:'16', rx:'1'});
 } else if (name === 'resume') {
  add('polygon', {points:'6 3 20 12 6 21 6 3'});
 } else if (name === 'play') {
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  add('polygon', {points:'7 4 19 12 7 20 7 4', fill:'currentColor', stroke:'none'});
 } else if (name === 'hide') {
  add('path', {d:'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94'});
  add('path', {d:'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19'});
  add('line', {x1:'1', y1:'1', x2:'23', y2:'23'});
 }
 return svg;
}

function extClass(ext) {
 const e = ext.toLowerCase();
 if (['doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'pages', 'key'].includes(e)) return ' ext-doc';
 if (['pdf'].includes(e)) return ' ext-pdf';
 if (['zip', 'rar', '7z', 'tar', 'gz'].includes(e)) return ' ext-zip';
 if (['txt', 'md', 'json', 'csv', 'log', 'py', 'js', 'go', 'html', 'css'].includes(e)) return ' ext-txt';
 if (['apk', 'exe', 'msi', 'dmg', 'ipa'].includes(e)) return ' ext-app';
 return '';
}

function readPreferences() {
 try { preferences = {...preferences, ...JSON.parse(localStorage.getItem('visibility-' + state.self.id) || '{}')}; } catch {}
 if (preferences.paletteVersion !== 4) { preferences.hues = {}; preferences.paletteVersion = 4; }
}
function persistPreferences() {
 localStorage.setItem('visibility-' + state.self.id, JSON.stringify(preferences));
 rendered = '';
 render();
}
function offlineAge(peer) { return peer.online ? 0 : Math.max(0, Date.now() - new Date(peer.offlineSince).getTime()); }
function retainedItem(peer, item) { return peer.online || offlineAge(peer) < (item.kind === 'text' ? OFFLINE_TEXT_MS : OFFLINE_FILE_MS); }
function visibleItem(peer, item) { return !preferences.devices[peer.id] && !preferences.items[peer.id + '/' + item.id] && retainedItem(peer, item); }

function tint(el, id) {
 if (preferences.hues[id] === undefined) {
  const used = Object.values(preferences.hues);
  let hue = CURATED_HUES[0];
  if (state?.self?.id && id === state.self.id && !used.includes(226)) {
   hue = 226;
  } else {
   const pool = CURATED_HUES.filter(h => !used.includes(h));
   const candidates = pool.length ? pool : Array.from({length: 12}, (_, i) => (i * 30 + 18) % 360);
   let best = -1;
   for (const candidate of candidates) {
    const distance = used.length ? Math.min(...used.map(v => Math.min(Math.abs(candidate - v), 360 - Math.abs(candidate - v)))) : 360;
    if (distance > best) { best = distance; hue = candidate; }
   }
  }
  preferences.hues[id] = hue;
  localStorage.setItem('visibility-' + state.self.id, JSON.stringify(preferences));
 }
 const hue = preferences.hues[id];
 el.style.setProperty('--hue', String(hue));
 el.style.setProperty('--tint', `hsl(${hue} 78% 52%)`);
 el.dataset.device = id;
}

async function changeSettings(changes) { await api('/api/settings', {...state.self, ...changes}); await load(); }

function manager() {
 const scrollTop = $('contentManager').scrollTop;
 const focused = document.activeElement?.dataset.focus;
 $('deviceVisibility').replaceChildren();
 const offline = state.peers.filter(p => !p.online).length;
 $('managerSummary').textContent = `${state.self.items.length} 条我的内容 · ${state.peers.filter(p => p.online).length} 台在线 · ${offline} 台离线`;
 $('clearOffline').disabled = !offline;
 const peers = [...state.peers].sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
 for (const p of [{id:'self', name:'我的共享', online:true, items:state.self.items}, ...peers]) {
  const own = p.id === 'self';
  const items = own ? p.items : p.items.filter(item => retainedItem(p, item));
  const group = element('section', 'device-group');
  tint(group, p.id === 'self' ? state.self.id : p.id);
  const title = element('div', 'manager-device');
  const heading = element('div', 'manager-heading');
  heading.append(element('strong', '', p.name));
  let status = '离线';
  if (own) status = state.self.enabled ? '正在共享' : '共享已暂停';
  else if (p.online) { status = p.enabled ? '在线' : '对方已暂停'; if (p.locked) status = '需要共享码'; }
  heading.append(element('span', 'manager-status' + (p.online ? ' online' : ''), `${status} · ${items.length} 条`));
  title.append(heading);
  if (!own) {
   const toggle = element('button', 'light-button', preferences.devices[p.id] ? '显示设备' : '隐藏设备');
   toggle.type = 'button';
   toggle.dataset.focus = 'device-' + p.id;
   toggle.setAttribute('aria-pressed', String(!preferences.devices[p.id]));
   toggle.onclick = () => { preferences.devices[p.id] = !preferences.devices[p.id]; persistPreferences(); manager(); };
   title.append(toggle);
  }
  group.append(title);
  for (const item of items) {
   const row = element('div', 'manager-row');
   const label = element('label', 'manager-item');
   const description = element('span', 'manager-description');
   description.append(element('span', 'manager-name', item.kind === 'text' ? item.text : item.name));
   let detail = item.kind === 'text' ? '离线文字 · 临时保留' : '离线文件 · 暂不可下载';
   if (own) detail = item.hidden ? '已暂停此条' : '共享中';
   else if (p.online) detail = '来自附近设备';
   description.append(element('small', '', `${kindName(item.kind)} · ${item.kind === 'text' ? item.text.length + ' 字' : size(item.size)} · ${detail}`));
   const check = element('input');
   check.type = 'checkbox';
   check.checked = own ? !item.hidden : !preferences.items[p.id + '/' + item.id];
   check.dataset.focus = p.id + '/' + item.id;
   check.setAttribute('aria-label', (own ? '共享 ' : '显示 ') + (item.kind === 'text' ? item.text : item.name));
   check.onchange = async () => {
    check.disabled = true;
    try {
     if (own) { await api(`/api/items/${item.id}/visibility`, {hidden: !check.checked}); await load(); }
     else { preferences.items[p.id + '/' + item.id] = !check.checked; persistPreferences(); manager(); }
    } catch (e) { check.checked = !check.checked; toast(e.message); }
    finally { check.disabled = false; }
   };
   label.append(description, check);
   row.append(label);
   if (own) {
    const remove = element('button', 'manager-remove', '撤下');
    remove.type = 'button';
    remove.setAttribute('aria-label', '撤下 ' + (item.kind === 'text' ? item.text : item.name));
    remove.onclick = async () => {
     remove.disabled = true;
     try { await api(`/api/items/${item.id}`, undefined, 'DELETE'); await load(); toast('已撤下共享，原始文件保留'); }
     catch (e) { remove.disabled = false; toast(e.message); }
    };
    row.append(remove);
   }
   group.append(row);
  }
  if (!items.length) {
   let empty = '过期内容已自动清理';
   if (own) empty = '添加文件或文字，即可开始共享';
   else if (p.online) empty = '对方暂无可见内容';
   group.append(element('p', 'manager-empty', empty));
  }
  if (!own && !p.online) {
   const forget = element('button', 'quiet forget-device', '移除此离线设备');
   forget.type = 'button';
   forget.onclick = () => clearOffline(p.id);
   group.append(forget);
  }
  $('deviceVisibility').append(group);
 }
 if (focused) {
  const control = Array.from($('deviceVisibility').querySelectorAll('[data-focus]')).find(el => el.dataset.focus === focused);
  control?.focus({preventScroll: true});
 }
 $('contentManager').scrollTop = scrollTop;
}

function kindName(kind) { return {text:'文字', image:'图片', video:'视频', file:'文件'}[kind] || '文件'; }
async function clearOffline(id) {
 try {
  const result = await api(id ? `/api/peers/${id}` : '/api/peers/cleanup', undefined, id ? 'DELETE' : 'POST');
  await load();
  toast(`已清理 ${result.removed} 台离线设备的缓存，已下载文件保留`);
 } catch (e) { toast(e.message); }
}
const size = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
function element(tag, cls, text) { const el = document.createElement(tag); if (cls) el.className = cls; if (text !== undefined) el.textContent = text; return el; }
function openLabel(kind) { return kind === 'image' ? '打开图片' : kind === 'video' ? '打开视频' : '打开文件'; }
function toast(message, options) {
 const el = $('toast');
 clearTimeout(toastTimer);
 el.onclick = null;
 if (options && options.actionLabel && typeof options.onAction === 'function') {
  el.classList.add('has-action');
  const label = element('span', 'toast-text', message);
  const btn = element('button', 'toast-action', options.actionLabel);
  btn.type = 'button';
  const trigger = e => {
   e.stopPropagation();
   options.onAction();
  };
  btn.onclick = trigger;
  el.onclick = trigger;
  el.replaceChildren(label, btn);
 } else {
  el.classList.remove('has-action');
  el.replaceChildren(document.createTextNode(message));
 }
 el.hidden = false;
 toastTimer = setTimeout(() => {
  el.hidden = true;
  el.onclick = null;
 }, options?.duration || 4200);
}
async function api(path, body, method = 'POST') {
 const res = await fetch(path, {method, headers: {'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body)});
 if (!res.ok) throw Error(await res.text());
 return res.json();
}
function updateSyncStatus(connected = true) {
 const msg = $('refresh').disabled ? '正在同步…' : !connected ? '正在重连…' : (state?.saveError || '');
 $('syncStatus').textContent = msg;
 $('syncStatus').hidden = !msg;
}

async function load(force = false) {
 while (loading) { if (!force) return loading; await loading; }
 loading = (async () => {
  try {
   const res = await fetch('/api/state');
   if (!res.ok) throw Error();
   state = await res.json();
   readPreferences();
   $('toggleSharing').textContent = state.self.enabled ? '共享：开' : '共享：关';
   $('toggleSharing').setAttribute('aria-pressed', String(state.self.enabled));
   $('toggleAutoSave').textContent = state.self.autoSave ? '自动保存：开' : '自动保存：关';
   $('toggleAutoSave').setAttribute('aria-pressed', String(!!state.self.autoSave));
   $('deviceSettings').classList.toggle('paused', !state.self.enabled);
   $('deviceName').textContent = state.self.name;
   updateSyncStatus();
   const view = JSON.stringify({
    self: state.self,
    peers: state.peers.map(({updated, ...p}) => p).sort((a, b) => a.id.localeCompare(b.id)),
    filter,
    expiry: state.peers.map(p => [p.id, offlineAge(p) < OFFLINE_FILE_MS, offlineAge(p) < OFFLINE_TEXT_MS]).sort((a, b) => a[0].localeCompare(b[0]))
   });
   if (view !== rendered) { rendered = view; render(); if ($('contentManager').open) manager(); }
   return true;
  } catch { updateSyncStatus(false); return false; }
  finally { renderDownloads(); }
 })();
 try { return await loading; } finally { loading = false; }
}

function contentURL(peer, item, download = false) {
 return `/api/content/${encodeURIComponent(peer)}/${encodeURIComponent(item.id)}${download ? '?download=1' : ''}`;
}

function buildTopBar(item, peer, name, online) {
 const top = element('div', 'item-top');
 const src = element('span', 'item-source');
 src.append(element('span', 'source-dot'), document.createTextNode(name));
 top.append(src);
 if (item.hidden) top.append(element('span', 'offline-badge', '未共享'));
 if (!online) top.append(element('span', 'offline-badge', '离线'));
 if (peer === 'self') {
  const remove = element('button', 'remove', '×');
  remove.type = 'button';
  remove.title = '撤下共享';
  remove.setAttribute('aria-label', `撤下 ${item.kind === 'text' ? '文字' : item.name}`);
  remove.onclick = async () => {
   try { await api(`/api/items/${item.id}`, undefined, 'DELETE'); await load(); toast('已撤下共享，原始文件保留'); }
   catch (e) { toast(e.message); }
  };
  top.append(remove);
 }
 return top;
}

function buildFileTile(badgeText, titleText, sizeBytes, isOffline = false) {
 const tile = element('div', 'file-tile');
 tile.append(element('span', 'file-badge' + (isOffline ? ' offline-tag' : extClass(badgeText)), badgeText));
 const info = element('div', 'file-info');
 const title = element('h3', 'file-title', titleText);
 title.title = titleText;
 info.append(title, element('span', 'meta', size(sizeBytes)));
 tile.append(info);
 return tile;
}

function buildMediaMeta(titleText, sizeBytes) {
 const row = element('div', 'media-meta');
 const title = element('h3', 'file-title', titleText);
 title.title = titleText;
 row.append(title, element('span', 'meta', size(sizeBytes)));
 return row;
}

function buildActions(item, peer, online) {
 const actions = element('div', 'item-actions');
 if (item.kind === 'text') {
  const copy = element('button', 'action-primary');
  copy.type = 'button';
  copy.setAttribute('aria-label', '复制文字');
  copy.append(svgIcon('copy'), element('span', '', '复制'));
  copy.onclick = async () => {
   try {
    if (window.Android) Android.copyText(item.text);
    else await navigator.clipboard.writeText(item.text);
    toast('已复制');
   } catch { toast('复制失败，请选中文字复制'); }
  };
  actions.append(copy);
 }
 if (online || item.kind === 'text') {
  const isPrimary = item.kind !== 'text';
  const save = element('a', isPrimary ? 'action-primary' : 'action-icon');
  save.append(svgIcon('save'));
  if (isPrimary) save.append(element('span', '', '保存'));
  else { save.title = '保存为文本文件'; save.setAttribute('aria-label', '保存'); }
  save.href = contentURL(peer, item, true);
  save.download = item.kind === 'text' ? '文字片段.txt' : item.name;
  save.onclick = async e => {
   if (window.Android) {
    e.preventDefault();
    const id = Number(Android.download(new URL(save.href).href, save.download, item.kind, item.size ?? -1));
    watchDownload(id, item.kind);
   } else if (document.documentElement.classList.contains('desktop')) {
    e.preventDefault();
    const progressTimer = setTimeout(() => toast('正在保存…', {duration: 15000}), 280);
    try {
     const saved = await api(`/api/save/${encodeURIComponent(peer)}/${encodeURIComponent(item.id)}`);
     clearTimeout(progressTimer);
     toast('保存成功', {
      actionLabel: openLabel(saved.kind || item.kind),
      onAction: () => api(`/api/open/${encodeURIComponent(saved.token)}`).catch(err => toast(err.message)),
      duration: 6000
     });
    } catch (err) {
     clearTimeout(progressTimer);
     toast(err.message || '保存失败');
    }
   }
  };
  actions.append(save);
 }
 if (peer === 'self') {
  const label = item.hidden ? '恢复共享' : '暂停此条';
  const visibility = element('button', 'action-icon action-push');
  visibility.type = 'button';
  visibility.title = label;
  visibility.setAttribute('aria-label', label);
  visibility.append(svgIcon(item.hidden ? 'resume' : 'pause'));
  visibility.onclick = async () => {
   try { await api(`/api/items/${item.id}/visibility`, {hidden: !item.hidden}); await load(); }
   catch (e) { toast(e.message); }
  };
  actions.append(visibility);
 } else {
  const hide = element('button', 'action-icon action-push');
  hide.type = 'button';
  hide.title = '隐藏此条';
  hide.setAttribute('aria-label', `隐藏 ${item.kind === 'text' ? item.text : item.name}`);
  hide.append(svgIcon('hide'));
  hide.onclick = () => { preferences.items[peer + '/' + item.id] = true; persistPreferences(); };
  actions.append(hide);
 }
 return actions;
}

function render() {
 const peers = state.peers.sort((a, b) => a.name.localeCompare(b.name));
 const onlineCount = peers.filter(p => p.online).length;
 $('peerCount').textContent = `${onlineCount}`;
 $('filters').querySelectorAll('.device-filter').forEach(e => e.remove());
 const listedPeers = peers.filter(p => !preferences.devices[p.id] && (p.online || p.items.some(item => retainedItem(p, item))));
 $('filters').hidden = !listedPeers.length;
 if (filter !== 'all' && !listedPeers.some(p => p.id === filter)) filter = 'all';
 for (const p of listedPeers) {
  const button = element('button', 'chip device-filter' + (filter === p.id ? ' selected' : ''));
  button.type = 'button';
  button.setAttribute('aria-pressed', String(filter === p.id));
  button.setAttribute('aria-label', p.name + (p.online ? '' : ' · 离线'));
  tint(button, p.id);
  const avatar = element('span', 'peer-avatar', (p.name || '?').slice(0, 1).toUpperCase());
  avatar.setAttribute('aria-hidden', 'true');
  button.append(avatar, element('span', '', p.name + (p.online ? '' : ' · 离线')));
  button.onclick = () => setFilter(filter === p.id ? 'all' : p.id);
  $('filters').append(button);
 }
 $('peerStatus').replaceChildren();
 for (const p of peers) {
  if (preferences.devices[p.id] || (!p.online && offlineAge(p) >= OFFLINE_FILE_MS) || !p.error || (filter !== 'all' && filter !== p.id)) continue;
  const note = element('div', 'peer-note');
  note.append(element('span', '', `${p.name} · ${p.error}`));
  if (p.locked) {
   const form = element('form');
   const input = element('input');
   input.type = 'password';
   input.placeholder = '输入共享码';
   input.setAttribute('aria-label', `${p.name} 的共享码`);
   const button = element('button', 'light-button', '解锁');
   form.append(input, button);
   form.onsubmit = async e => {
    e.preventDefault();
    try {
     await api(`/api/unlock/${p.id}`, {code: input.value});
     await load();
     if (state.peers.find(x => x.id === p.id)?.locked) toast('共享码不正确');
    } catch (e) { toast(e.message); }
   };
   note.append(form);
  }
  $('peerStatus').append(note);
 }

 const entries = [];
 if (filter === 'all') for (const item of state.self.items) entries.push({item, peer:'self', name:'我的共享', online:true, order:entries.length});
 for (const p of peers) if (filter === 'all' || filter === p.id) for (const item of p.items.filter(item => visibleItem(p, item))) entries.push({item, peer:p.id, name:p.name, online:p.online, order:entries.length});
 const matches = entries.filter(({item, name}) => (kindFilter === 'all' || item.kind === kindFilter) && (!query || `${item.text || ''} ${item.name} ${name}`.toLocaleLowerCase().includes(query)));
 matches.sort((a, b) => new Date(b.item.created) - new Date(a.item.created) || b.order - a.order);
 $('itemCount').textContent = matches.length;
 $('empty').hidden = matches.length > 0;
 $('emptyText').textContent = query || kindFilter !== 'all' ? '无匹配内容' : '暂无内容';
 $('searchClear').hidden = !query;

 const existing = new Map(Array.from($('items').children, card => [card.dataset.key, card]));
 const wanted = new Set(matches.map(({peer, item}) => peer + '/' + item.id));
 for (const [key, card] of existing) if (!wanted.has(key)) card.remove();

 let position = 0;
 for (const {item, peer, name, online} of matches) {
  const key = peer + '/' + item.id, version = JSON.stringify({item, name, online});
  const previous = existing.get(key);
  if (previous?.dataset.version === version) {
   if ($('items').children[position] !== previous) $('items').insertBefore(previous, $('items').children[position] || null);
   position++;
   continue;
  }
  previous?.remove();

  const card = element('article', 'item' + (item.hidden ? ' is-hidden-own' : ''));
  card.dataset.kind = item.kind;
  tint(card, peer === 'self' ? state.self.id : peer);
  card.dataset.key = key;
  card.dataset.version = version;

  const isMedia = online && (item.kind === 'image' || item.kind === 'video');
  if (isMedia) {
   const hero = element('div', 'media-hero');
   hero.append(buildTopBar(item, peer, name, online));
   if (item.kind === 'image') {
    const preview = element('button', 'preview');
    preview.type = 'button';
    preview.setAttribute('aria-label', `查看 ${item.name}`);
    preview.setAttribute('aria-expanded', 'false');
    const img = element('img');
    img.alt = item.name;
    img.loading = 'lazy';
    img.src = contentURL(peer, item);
    img.onerror = () => { img.replaceWith(element('span', 'file-icon', '▧')); };
    preview.append(img);
    preview.onclick = () => {
     const expanded = card.classList.toggle('expanded');
     preview.setAttribute('aria-expanded', String(expanded));
    };
    hero.append(preview);
   } else {
    const play = element('button', 'play');
    play.type = 'button';
    play.setAttribute('aria-label', `播放 ${item.name}`);
    play.setAttribute('aria-expanded', 'false');
    const badge = element('span', 'play-circle');
    badge.append(svgIcon('play'));
    play.append(badge);
    const video = element('video');
    video.src = contentURL(peer, item);
    video.controls = true;
    video.preload = 'none';
    video.hidden = true;
    video.setAttribute('playsinline', '');
    play.onclick = async () => {
     video.hidden = !video.hidden;
     play.setAttribute('aria-expanded', String(!video.hidden));
     if (video.hidden) video.pause();
     else try { await video.play(); } catch { toast('暂时无法播放，可保存后打开'); }
    };
    hero.append(play, video);
   }
   const footer = element('div', 'media-footer');
   footer.append(buildMediaMeta(item.name, item.size), buildActions(item, peer, online));
   card.append(hero, footer);
  } else {
   const inner = element('div', 'card-inner');
   inner.append(buildTopBar(item, peer, name, online));
   if (item.kind === 'text') {
    const textEl = element('div', 'item-text' + (/^https?:\/\/\S+$/i.test(item.text.trim()) ? ' is-link' : ''), item.text);
    inner.append(textEl);
   } else if (!online) {
    inner.append(buildFileTile('离线', item.name, item.size, true));
   } else {
    const ext = (item.name.includes('.') ? item.name.split('.').pop() : 'FILE').slice(0, 6).toUpperCase() || 'FILE';
    inner.append(buildFileTile(ext, item.name, item.size));
   }
   inner.append(buildActions(item, peer, online));
   card.append(inner);
  }

  $('items').insertBefore(card, $('items').children[position] || null);
  position++;
 }
}

function setFilter(value) { filter = value; rendered = ''; if (state) render(); }
function autoSizeTextarea() {
 const ta = $('text');
 ta.style.height = 'auto';
 ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
}
function updateDraft() {
 $('publish').disabled = busy || (!selected.length && !$('text').value.trim());
 $('textCount').textContent = $('text').value.length ? `${$('text').value.length} 字` : '';
 autoSizeTextarea();
}
function pick(files) {
 for (const file of files) selected.push({file, preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null});
 renderPending();
}
function renderPending() {
 $('pending').replaceChildren();
 $('pending').hidden = !selected.length;
 selected.forEach((entry, i) => {
  const chip = element('div', 'pending-item');
  if (entry.preview) { const img = element('img'); img.src = entry.preview; img.alt = ''; chip.append(img); }
  chip.append(element('span', '', entry.file.name));
  const remove = element('button', '', '×');
  remove.type = 'button';
  remove.setAttribute('aria-label', `移除 ${entry.file.name}`);
  remove.disabled = busy;
  remove.onclick = () => { if (entry.preview) URL.revokeObjectURL(entry.preview); selected.splice(i, 1); renderPending(); };
  chip.append(remove);
  $('pending').append(chip);
 });
 updateDraft();
}
function upload(files) {
 return new Promise((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/files');
  const data = new FormData();
  files.forEach(f => data.append('files', f.file, f.file.name));
  xhr.upload.onprogress = e => {
   if (e.lengthComputable) {
    $('progress').value = e.loaded / e.total * 100;
    $('composeHint').textContent = `正在添加 ${Math.round(e.loaded / e.total * 100)}%`;
   }
  };
  xhr.onerror = () => reject(Error('连接中断，已完成的文件会保留'));
  xhr.onload = () => xhr.status === 200 ? resolve() : reject(Error(xhr.responseText || '文件添加失败'));
  xhr.send(data);
 });
}

$('publish').onclick = async () => {
 if (busy) return;
 busy = true;
 updateDraft();
 $('pickFiles').disabled = true;
 $('pickPhotos').disabled = true;
 $('text').disabled = true;
 $('progress').hidden = false;
 renderPending();
 try {
  if (selected.length) {
   await upload(selected);
   selected.forEach(f => { if (f.preview) URL.revokeObjectURL(f.preview); });
   selected = [];
   renderPending();
  }
  if ($('text').value.trim()) {
   await api('/api/text', {text: $('text').value});
   $('text').value = '';
  }
  toast('已发布，附近设备将自动看到');
 } catch (e) { toast(e.message); }
 finally {
  busy = false;
  $('pickFiles').disabled = false;
  $('pickPhotos').disabled = false;
  $('text').disabled = false;
  $('progress').hidden = true;
  $('composeHint').textContent = '';
  renderPending();
  await load();
 }
};

$('pickFiles').onclick = () => $('files').click();
$('pickPhotos').onclick = () => $('photos').click();
for (const id of ['files', 'photos']) $(id).onchange = e => { pick(e.target.files); e.target.value = ''; };
$('text').oninput = updateDraft;
$('text').addEventListener('keydown', e => {
 if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !$('publish').disabled) {
  e.preventDefault();
  $('publish').click();
 }
});

/* Full-window drag & drop */
let dragDepth = 0;
window.addEventListener('dragenter', e => {
 if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
 e.preventDefault();
 dragDepth++;
 if (!busy) $('dropOverlay').hidden = false;
});
window.addEventListener('dragover', e => {
 if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
 e.preventDefault();
});
window.addEventListener('dragleave', () => {
 dragDepth = Math.max(0, dragDepth - 1);
 if (dragDepth === 0) $('dropOverlay').hidden = true;
});
window.addEventListener('drop', e => {
 e.preventDefault();
 dragDepth = 0;
 $('dropOverlay').hidden = true;
 if (!busy && e.dataTransfer?.files?.length) pick(e.dataTransfer.files);
});

$('refresh').onclick = async () => {
 const button = $('refresh');
 button.disabled = true;
 button.setAttribute('aria-busy', 'true');
 updateSyncStatus();
 let connected = !!state;
 const animation = button.querySelector('svg').animate([{transform: 'rotate(0deg)'}, {transform: 'rotate(360deg)'}], {duration: 800, iterations: Infinity});
 try {
  await api('/api/refresh');
  connected = await load(true);
  if (!connected) throw Error('未能读取同步结果，请重试');
  const online = state.peers.filter(p => p.online).length;
  toast(online ? `刷新完成 · ${online} 台在线设备${state.peers.some(p => p.locked) ? ' · 部分设备需要共享码' : ''}` : '暂未连接到附近设备 · 请确认两端已打开并连接同一网络');
 } catch (e) { toast(e.message); }
 finally { animation.cancel(); button.disabled = false; button.removeAttribute('aria-busy'); updateSyncStatus(connected); }
};

function openSettings() {
 if (!state) return;
 $('nameInput').value = state.self.name;
 $('codeInput').value = state.self.code || '';
 $('enabledInput').checked = state.self.enabled;
 $('autoSaveInput').checked = !!state.self.autoSave;
 $('addresses').replaceChildren();
 for (const addr of state.addresses) {
  const pill = element('button', 'address-pill', addr);
  pill.type = 'button';
  pill.onclick = async () => {
   try {
    if (window.Android) Android.copyText(addr);
    else await navigator.clipboard.writeText(addr);
    toast(`已复制 ${addr}`);
   } catch { toast('复制失败'); }
  };
  $('addresses').append(pill);
 }
 $('settings').showModal();
}

$('deviceSettings').onclick = openSettings;
if ($('quickConnect')) $('quickConnect').onclick = () => { openSettings(); setTimeout(() => $('addressInput').focus(), 60); };
$('settingsClose').onclick = () => $('settings').close();
$('saveSettings').onclick = async () => {
 try {
  await api('/api/settings', {name: $('nameInput').value, enabled: $('enabledInput').checked, code: $('codeInput').value, autoSave: $('autoSaveInput').checked});
  $('settings').close();
  await load();
  toast('设置已保存');
 } catch (e) { toast(e.message); }
};
$('connect').onclick = async () => {
 $('connect').disabled = true;
 try {
  await api('/api/connect', {address: $('addressInput').value, code: $('remoteCode').value});
  $('settings').close();
  await load();
  toast('设备已连接');
 } catch (e) { toast(e.message); }
 finally { $('connect').disabled = false; }
};

$('toggleSharing').onclick = async () => { try { await changeSettings({enabled: !state.self.enabled}); } catch (e) { toast(e.message); } };
$('toggleAutoSave').onclick = async () => {
 try {
  await changeSettings({autoSave: !state.self.autoSave});
  toast(state.self.autoSave ? '自动保存已开启 · 下载/邻享' : '自动保存已关闭');
 } catch (e) { toast(e.message); }
};
$('manageDevices').onclick = () => { manager(); $('contentManager').showModal(); };
$('managerClose').onclick = () => $('contentManager').close();
$('clearOffline').onclick = () => clearOffline();

$('search').oninput = () => { query = $('search').value.trim().toLocaleLowerCase(); if (state) render(); };
$('searchClear').onclick = () => { $('search').value = ''; query = ''; render(); $('search').focus(); };
$('kindFilter').querySelectorAll('[data-kind]').forEach(button => button.onclick = () => {
 kindFilter = button.dataset.kind;
 $('kindFilter').querySelectorAll('[data-kind]').forEach(option => option.setAttribute('aria-pressed', String(option.dataset.kind === kindFilter)));
 if (state) render();
});

function updateBackgroundWarning() {
 if (!window.Android || typeof Android.isIgnoringBatteryOptimizations !== 'function') return;
 const allowed = !!Android.isIgnoringBatteryOptimizations();
 if ($('bgBanner')) $('bgBanner').hidden = allowed;
 if ($('backgroundSettings')) $('backgroundSettings').textContent = allowed ? '已允许熄屏后台共享 ✓' : '允许熄屏后台共享（推荐开启）';
}
if (window.Android && Android.backgroundSettings) {
 $('backgroundSettings').hidden = false;
 $('backgroundSettings').onclick = () => Android.backgroundSettings();
 if ($('bgBannerEnable')) $('bgBannerEnable').onclick = () => Android.backgroundSettings();
}
if (window.Android && Android.appBackgroundSettings) {
 $('vendorBackgroundSettings').hidden = false;
 $('vendorBackgroundSettings').onclick = () => Android.appBackgroundSettings();
 if ($('bgBannerApp')) $('bgBannerApp').onclick = () => Android.appBackgroundSettings();
}
updateBackgroundWarning();

let downloadView = '', downloadWatchTimer;
function findDownloadJob(jobId) {
 if (!window.Android || !Android.downloadState) return null;
 try {
  const data = JSON.parse(Android.downloadState());
  return data.items.find(j => j.id === jobId) || null;
 } catch { return null; }
}
function watchDownload(jobId, fallbackKind) {
 clearTimeout(downloadWatchTimer);
 renderDownloads();
 if (!(jobId > 0)) return;
 const startedAt = Date.now();
 const check = () => {
  renderDownloads();
  const job = findDownloadJob(jobId);
  if (!job) return;
  if (job.status === 'complete') {
   toast('保存成功', {
    actionLabel: openLabel(job.kind || fallbackKind),
    onAction: () => Android.openDownload(job.id),
    duration: 6000
   });
   return;
  }
  if (job.status === 'failed' || job.status === 'unavailable') {
   toast(job.error || '保存失败');
   return;
  }
  if (Date.now() - startedAt >= 280) {
   const pct = job.total > 0 ? ` ${Math.min(99, Math.round(job.bytes / job.total * 100))}%` : '';
   toast(`正在保存${pct}…`, {duration: 15000});
  }
  downloadWatchTimer = setTimeout(check, 140);
 };
 check();
}
function renderDownloads() {
 if (!window.Android || !Android.downloadState) return;
 const snapshot = Android.downloadState();
 if (snapshot === downloadView) return;
 downloadView = snapshot;
 const data = JSON.parse(snapshot), active = data.items.filter(job => ['queued', 'downloading', 'finishing'].includes(job.status)).length;
 const labelEl = $('downloadsButton').querySelector('.btn-label');
 const labelText = active ? '下载 · ' + active : '下载';
 if (labelEl) labelEl.textContent = labelText; else $('downloadsButton').textContent = labelText;
 $('downloadList').replaceChildren();
 if (data.error) $('downloadList').append(element('p', 'download-error', data.error));
 if (!data.items.length) $('downloadList').append(element('p', 'muted', '暂无下载'));
 for (const job of data.items) {
  const row = element('section', 'download-row'), title = element('div', 'download-heading');
  title.append(element('strong', '', job.name));
  if (['complete', 'failed', 'unavailable'].includes(job.status)) {
   const action = element('button', 'light-button', job.status === 'complete' ? '打开' : job.status === 'unavailable' ? '重新下载' : '重试');
   action.onclick = () => { if (job.status === 'complete') Android.openDownload(job.id); else { Android.retryDownload(job.id); renderDownloads(); } };
   title.append(action);
  }
  row.append(title);
  const labels = {queued:'等待下载', downloading:'正在下载', finishing:'正在保存', complete:'已保存', unavailable:'曾保存 · 本地文件已移走或不可访问', failed: job.error || '下载失败'};
  row.append(element('p', job.status === 'failed' ? 'download-error' : 'muted', labels[job.status] + ' · ' + size(job.bytes) + (job.total >= 0 ? ' / ' + size(job.total) : '')));
  if (['queued', 'downloading', 'finishing'].includes(job.status)) {
   const progress = element('progress');
   if (job.total > 0) { progress.max = job.total; progress.value = job.bytes; }
   progress.setAttribute('aria-label', job.name + ' 下载进度');
   row.append(progress);
  }
  $('downloadList').append(row);
 }
}
function showDownloads() { renderDownloads(); if (!$('downloads').open) $('downloads').showModal(); }
$('downloadsClose').onclick = () => $('downloads').close();
if (window.Android && Android.downloadState) { $('downloadsButton').hidden = false; $('downloadsButton').onclick = showDownloads; }

load();
setInterval(() => { if (!document.hidden) load(); }, 1000);
document.addEventListener('visibilitychange', () => {
 if (!document.hidden) { load(); updateBackgroundWarning(); api('/api/refresh').then(() => load(true)).catch(() => {}); }
});
