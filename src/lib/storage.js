// ブラウザへの保存。どれも失敗しても画面は止めない
export const KEY = 'efu-board-v1';
export const DRAFT = 'efu-board-draft';
export const INTRO = 'efu-board-intro';
export const BACKUP = 'efu-board-backup';
export const PLAN = 'efu-board-plan';
export const DESKTOP = 'efu-board-desktop';
export const TEAMS = 'efu-board-teams';

export function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) || fallback;
  } catch {
    return fallback;
  }
}
export function store(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
// タブを閉じると消える保存先。value が null なら消す
export function session(key, value) {
  try {
    if (value === undefined) return JSON.parse(sessionStorage.getItem(key));
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    return null;
  }
}
