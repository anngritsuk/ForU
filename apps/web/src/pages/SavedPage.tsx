// =====================================================================
// SavedPage — экран «Сохранённое». Заглушка.
// Реализация = тот же FeedCard, но из коллекции `saved` пользователя.
// =====================================================================

export default function SavedPage() {
  return (
    <div style={{ maxWidth: 880, margin: '0 auto' }}>
      <h1
        style={{
          fontFamily: 'var(--font-display)',
          fontSize: 32,
          fontWeight: 500,
          color: 'var(--ink-0)',
          marginBottom: 8,
        }}
      >
        Сохранённое
      </h1>
      <p style={{ color: 'var(--ink-2)', fontSize: 13 }}>
        Здесь будут материалы, которые вы отложите на потом.
      </p>
    </div>
  );
}
