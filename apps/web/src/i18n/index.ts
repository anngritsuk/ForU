// =====================================================================
// i18n — публичный API: useT() + LanguageProvider.
//
// Использование:
//   import { useT } from '../i18n';
//   const { t, lang } = useT();
//   <h1>{t('feed.title')}</h1>
//   <p>{t('card.readTime', { n: 5 })}</p>
// =====================================================================

export { LanguageProvider, useT } from './LanguageContext';
export { translate, DICTS } from './dict';
export { formatRelativeTime } from './relativeTime';
