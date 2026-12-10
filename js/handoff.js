// 1v1(옛 둘이 한 판) ↔ 루미큐브 같이 넘어가기.
// 두 사이트가 같은 주소(icd09box.github.io) 아래에 있어서, 같은 탭이면 sessionStorage가 이어진다.
// 넘어가는 쪽이 역할·방 코드·이름을 적어 두면, 도착한 사이트가 읽고 바로 방을 열거나 들어간다.
const KEY = 'game-handoff';
const MAX_AGE_MS = 60 * 1000;
export const SITES = { rummikub: '../rummikub/', duo: '../duo-games/' };
export const validCode = c => typeof c === 'string' && /^[A-Z0-9]{4,6}$/.test(c);

/** role: 'host'(가서 방을 연다) | 'join'(가서 그 방에 들어간다) */
export function goTo(app, role, code, name, loc = globalThis.location, store = globalThis.sessionStorage) {
  if (!Object.hasOwn(SITES, app) || !validCode(code)) return false;
  try { store.setItem(KEY, JSON.stringify({ to: app, role, code, name: String(name || '').slice(0, 10), at: Date.now() })); } catch {}
  const url = new URL(SITES[app], loc.href);
  if (role === 'join') url.searchParams.set('room', code);
  loc.href = url.href;
  return true;
}

/** 이 사이트(app)로 넘어온 기록이 있으면 꺼내고 지운다. 한 번만 쓴다. */
export function takeHandoff(app, store = globalThis.sessionStorage) {
  let h = null;
  try { h = JSON.parse(store.getItem(KEY) || 'null'); store.removeItem(KEY); } catch { return null; }
  if (!h || h.to !== app || !validCode(h.code) || !['host', 'join'].includes(h.role)) return null;
  if (!(Date.now() - h.at < MAX_AGE_MS)) return null;
  return h;
}
