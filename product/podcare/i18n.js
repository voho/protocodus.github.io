// @ts-check
// The page in English, Czech and Slovak. The English text is the key, so the code and the HTML
// stay readable and a text without a translation shows in English.
import cs from './lang/cs.js';
import sk from './lang/sk.js';

const DICTIONARIES = { en: {}, cs, sk };
const KEY = 'podcare_language_v1';
const NUMBER = /\d+(?:[.:,]\d+)*/g;

export let language = 'en';
let dictionary = DICTIONARIES.en;

/**
 * Translates a text. `#` in a dictionary stands for the numbers of the text, in the same order,
 * and `{name}` is filled in from `names`, which are never translated.
 */
export function t(text, names) {
  let out = Object.prototype.hasOwnProperty.call(dictionary, text) ? dictionary[text] : undefined;
  if (out === undefined) {
    const numbers = text.match(NUMBER) || [];
    const templateKey = text.replace(NUMBER, '#');
    const template = Object.prototype.hasOwnProperty.call(dictionary, templateKey) ? dictionary[templateKey] : undefined;
    out = template?.replace(/#/g, () => localNumber(numbers.shift())) ?? text;
  }
  return names ? out.replace(/\{(\w+)\}/g, (match, name) => {
    // Use `in` so inherited getters like File.prototype.name still interpolate;
    // the string/number check below blocks Object.prototype methods.
    if (!(name in names)) return match;
    const val = names[name];
    return typeof val === 'string' || typeof val === 'number' ? val : match;
  }) : out;
}

export function localNumber(text) {
  return language === 'en' ? text : text.replace('.', ',');
}

/** The texts of the HTML, found before app.js changes any of them. */
function findTexts() {
  const found = [];
  const add = (text, show) => {
    const key = text.replace(/\s+/g, ' ').trim();
    if (Object.prototype.hasOwnProperty.call(cs, key) || Object.prototype.hasOwnProperty.call(cs, key.replace(NUMBER, '#'))) {
      found.push(() => show(text.match(/^\s*/)[0] + t(key) + text.match(/\s*$/)[0]));
    }
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = /** @type {Text} */ (walker.currentNode);
    add(node.data, (text) => { node.data = text; });
  }
  for (const name of ['aria-label', 'title', 'placeholder']) {
    for (const node of document.body.querySelectorAll(`[${name}]`)) {
      add(node.getAttribute(name), (text) => node.setAttribute(name, text));
    }
  }
  add(document.title, (text) => { document.title = text; });
  return found;
}
let texts = [];

function use(next) {
  language = next;
  dictionary = DICTIONARIES[next];
  document.documentElement.lang = next;
  for (const show of texts) show();
  for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('.languages button'))) {
    button.setAttribute('aria-pressed', String(button.lang === next));
  }
}

function savedLanguage() {
  try { return localStorage.getItem(KEY); }
  catch { return null; }
}

/** The language someone picked here or, failing that, Czech or Slovak if the browser prefers it. */
export function preferredLanguage() {
  const picked = savedLanguage();
  if (picked && Object.prototype.hasOwnProperty.call(DICTIONARIES, picked)) return picked;
  const first = typeof navigator !== 'undefined' && typeof navigator.language === 'string'
    ? navigator.language.slice(0, 2).toLowerCase()
    : '';
  return first === 'cs' || first === 'sk' ? first : null;
}

export function setLanguage(next) {
  if (!Object.prototype.hasOwnProperty.call(DICTIONARIES, next)) return;
  try { localStorage.setItem(KEY, next); }
  catch { /* It still applies until the page closes. */ }
  use(next);
}

/** Has to run before anything else changes the page. */
export function startLanguage() {
  texts = findTexts();
  use(preferredLanguage() || 'en');
}
