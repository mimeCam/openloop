// lang.js — shared language switcher. Active state persists in localStorage.
// Pages pass an onChange hook to re-render their own lang-dependent content.

(function() {
    'use strict';

    /** @typedef {(lang: string) => void} LangChange */

    const STORAGE_KEY = 'openloop-lang';
    const DEFAULT_LANG = 'en';
    const SEAT_SELECTOR = '.lang-btn';
    const PRESSED_ATTRIBUTE = 'aria-pressed';

    /** @param {LangChange} [onChange] @returns {string} */
    function initLangSwitcher(onChange) {
        const current = storedLang();
        bindLangButtons(current, onChange);
        return current;
    }

    /** @returns {string} */
    function storedLang() {
        console.assert(DEFAULT_LANG.length > 0, 'lang: DEFAULT_LANG names the language a refused storage falls back to');
        try {
            const stored = localStorage.getItem(STORAGE_KEY);
            return stored === null ? DEFAULT_LANG : stored;
        } catch { return DEFAULT_LANG; }
    }

    /** @param {string} lang */
    function storeLang(lang) {
        console.assert(lang.length > 0, 'lang: storeLang requires a non-empty language');
        try { localStorage.setItem(STORAGE_KEY, lang); }
        catch { return; }
    }

    /** @param {string} current @param {LangChange} [onChange] */
    function bindLangButtons(current, onChange) {
        const seats = langSeats();
        assertSeatContract(seats, current);
        seats.forEach(btn => {
            const lang = seatLang(btn);
            btn.addEventListener('click', () => setLang(lang, onChange));
            syncLangButton(btn, current);
        });
    }

    /** @param {NodeListOf<HTMLButtonElement>} seats @param {string} current */
    function assertSeatContract(seats, current) {
        console.assert(seats.length > 0, `lang: no ${SEAT_SELECTOR} seat on the page`);
        const langs = new Set();
        seats.forEach(btn => {
            const lang = seatLang(btn);
            console.assert(lang !== '', 'lang: data-lang must not be empty');
            console.assert(!langs.has(lang), `lang: two seats share data-lang ${lang}`);
            langs.add(lang);
        });
        console.assert(langs.has(current), `lang: no seat for ${current}`);
    }

    /** @param {string} lang @param {LangChange} [onChange] */
    function setLang(lang, onChange) {
        storeLang(lang);
        langSeats().forEach(btn => syncLangButton(btn, lang));
        if (onChange) onChange(lang);
    }

    /** @param {HTMLButtonElement} btn @param {string} lang */
    function syncLangButton(btn, lang) {
        btn.setAttribute(PRESSED_ATTRIBUTE, String(btn.dataset.lang === lang));
    }

    /** @returns {NodeListOf<HTMLButtonElement>} */
    function langSeats() {
        return /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll(SEAT_SELECTOR));
    }

    /** @param {HTMLButtonElement} btn @returns {string} */
    function seatLang(btn) {
        const lang = btn.dataset.lang;
        if (lang === undefined) throw new Error('lang: every seat needs data-lang');
        return lang;
    }

    // plain window global — the double cast types the slot for tsc (lib.dom knows no page globals)
    const w = /** @type {Window & { initLangSwitcher: typeof initLangSwitcher }} */ (/** @type {unknown} */ (window));
    w.initLangSwitcher = initLangSwitcher;
})();
