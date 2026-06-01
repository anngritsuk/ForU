// =====================================================================
// relativeTime — общий хелпер «5 мин назад» / «5 min ago» через t().
//
// Использование:
//   const { t } = useT();
//   formatRelativeTime(iso, t)
//
// Принимает функцию `t` извне, чтобы хелпер можно было вызывать в обычных
// функциях (не только в React-компонентах) и чтобы он переключал язык
// в момент рендера. Сами строки лежат в общем словаре под common.*.
// =====================================================================

type TFn = (key: string, params?: Record<string, string | number>) => string;

export function formatRelativeTime(iso: string, t: TFn): string {
  const now = Date.now();
  const then = new Date(iso).getTime();
  const diffSec = Math.floor((now - then) / 1000);
  if (diffSec < 60) return t('common.justNow');
  if (diffSec < 3600) return t('common.minutesAgo', { n: Math.floor(diffSec / 60) });
  if (diffSec < 86400) return t('common.hoursAgo', { n: Math.floor(diffSec / 3600) });
  if (diffSec < 172800) return t('common.yesterday');
  return t('common.daysAgo', { n: Math.floor(diffSec / 86400) });
}
