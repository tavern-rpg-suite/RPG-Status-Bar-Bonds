import en from './en.js';
import ru from './ru.js';

export const LANGUAGES = [
    { code: 'en', label: 'English' },
    { code: 'ru', label: 'Русский' },
];

export const I18N = { en, ru };

export function hasLocale(code) {
    return Object.prototype.hasOwnProperty.call(I18N, code);
}

export function resolveLang(code) {
    return hasLocale(code) ? code : 'en';
}

export function langOptionsHtml(selected) {
    return LANGUAGES
        .map(({ code, label }) => `<option value="${code}"${selected === code ? ' selected' : ''}>${label}</option>`)
        .join('');
}

export function getSection(section, langCode) {
    return (I18N[resolveLang(langCode)] || I18N.en)[section] || I18N.en[section] || {};
}

export function translate(section, langCode, key, vars) {
    const loc = getSection(section, langCode);
    const fb = I18N.en[section] || {};
    let str = loc[key];
    if (str === undefined) str = fb[key];
    if (str === undefined) return key;
    if (typeof str === 'string' && vars) {
        for (const k in vars) str = str.split(`{${k}}`).join(vars[k]);
    }
    return str;
}
