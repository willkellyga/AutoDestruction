// The player's language for words on screen (Will, 2026-11-25: "localize the game into the common languages we encounter on
// CrazyGames ... just the language on the menus, game and UI"). Any module imports T from here: it asks window.MMI18n,
// the dictionaries and the language picker (src/i18n-global.js, loaded by every page before its own code as
// /mm-i18n.js, or inlined in a one-file build). Without it (a test page, the worker, node) the English comes back.
//
//   T('Level {n}', { n: 4 })   the text is the English, written as it shows; {name} is filled in from the second argument.
// A count named n picks the plural form where a language has more than one (src/i18n/*.json may give
// { one, few, many, other } for such a line). The key is the English itself, so a line with no translation yet shows English.
const fill = (s, v) => (v ? String(s).replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? v[k] : m)) : String(s));
const G = () => (typeof window !== 'undefined' && window.MMI18n) || null;
export const T = (s, v) => { const g = G(); return g ? g.t(s, v) : fill(s, v); };
export const lang = () => { const g = G(); return g ? g.lang : 'en'; };
// A monster's or a player's name: kept as it is (a player called "Play" stays "Play"), but for the army's boss, whose
// name is a title (the Marshal) and so is said in the player's language.
export const TN = (n) => (n === 'The Marshal' ? T(n) : n);
