import { useState } from 'react'
import { Link } from 'react-router-dom'
import { apiSubmitAbuseReport } from '../api/abuse'

// Public abuse-report intake. Renders without authentication so a
// regulator, NGO, journalist, or anonymous tipster can file directly.
// Two columns: regulation/SLA on the left, form on the right; collapses
// to a single column on mobile.

const CATEGORIES = [
  { key: 'csam',          label: 'Детская порнография',           priority: true  },
  { key: 'terrorism',     label: 'Терроризм / экстремизм',         priority: true  },
  { key: 'drugs',         label: 'Распространение наркотиков',     priority: true  },
  { key: 'extremism',     label: 'Разжигание ненависти',           priority: true  },
  { key: 'doxxing',       label: 'Раскрытие персональных данных',  priority: true  },
  { key: 'harassment',    label: 'Травля',                          priority: false },
  { key: 'copyright',     label: 'Нарушение авторских прав',       priority: false },
  { key: 'legal_request', label: 'Запрос правоохранителей',         priority: false },
  { key: 'other',         label: 'Другое',                          priority: false },
]

export default function Abuse() {
  const [form, setForm] = useState({
    reporter_email: '', reporter_name: '', reporter_organization: '',
    category: '', target_url: '', description: '', evidence_url: '',
  })
  const [status, setStatus]   = useState('idle')   // idle | loading | success | error
  const [error, setError]     = useState('')
  const [ticket, setTicket]   = useState(null)

  const update = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    if (!form.reporter_email || !form.category || form.description.trim().length < 10) {
      setError('Заполните email, категорию и описание (минимум 10 символов).')
      setStatus('error')
      return
    }
    setStatus('loading'); setError('')
    try {
      const { data } = await apiSubmitAbuseReport(form)
      setTicket(data.data)
      setStatus('success')
    } catch (err) {
      setError(err?.response?.data?.error || 'Не удалось отправить. Попробуйте позже или напишите на abuse@axon.example.test.')
      setStatus('error')
    }
  }

  return (
    <div style={{
      flex: 1, overflowY: 'auto', overscrollBehaviorY: 'contain',
      background: 'var(--surface-1)',
      color: 'var(--text-1)',
      fontFamily: 'var(--font-ui)',
    }}>
      <div style={{ maxWidth: 1100, margin: '0 auto', padding: '40px 24px 80px' }}>
        <Link to="/" style={{ fontSize: 13, color: 'var(--text-3)', textDecoration: 'none' }}>← На главную</Link>
        <h1 style={{ margin: '20px 0 6px', fontSize: 28, fontFamily: 'var(--font-display)', letterSpacing: '-0.02em' }}>
          Отчёт о нарушении
        </h1>
        <p style={{ margin: '0 0 32px', color: 'var(--text-3)', fontSize: 14, maxWidth: 720 }}>
          Эта форма доступна без регистрации. Используйте её, чтобы сообщить о противоправном содержимом
          в публичных каналах AXON или направить официальный запрос от имени правоохранительных органов.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 32, alignItems: 'start' }} className="abuse-grid">
          {/* ── Регламент ── */}
          <section style={{
            background: 'var(--surface-2)',
            border: '1px solid var(--border-md)',
            borderRadius: 14,
            padding: 24,
          }}>
            <h2 style={{ margin: '0 0 14px', fontSize: 16, fontFamily: 'var(--font-display)' }}>Регламент обработки</h2>

            <h3 style={{ margin: '14px 0 6px', fontSize: 13, fontWeight: 600 }}>Каналы связи</h3>
            <p style={{ margin: '0 0 6px', fontSize: 13, color: 'var(--text-2)' }}>
              Электронная почта: <a href="mailto:abuse@axon.example.test" style={{ color: 'var(--accent)' }}>abuse@axon.example.test</a>
            </p>
            <p style={{ margin: '0 0 6px', fontSize: 13, color: 'var(--text-2)' }}>
              Запросы правоохранительных органов: <a href="mailto:legal@axon.example.test" style={{ color: 'var(--accent)' }}>legal@axon.example.test</a> (приём через эту форму с категорией «Запрос правоохранителей» эквивалентен)
            </p>

            <h3 style={{ margin: '18px 0 6px', fontSize: 13, fontWeight: 600 }}>Сроки реагирования</h3>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--text-2)', lineHeight: 1.6 }}>
              <li>Подтверждение получения — в течение 24 часов</li>
              <li>CSAM, терроризм — рассмотрение менее 12 часов</li>
              <li>Наркотики, экстремизм, раскрытие данных — менее 24 часов</li>
              <li>Прочие категории — менее 72 часов</li>
            </ul>

            <h3 style={{ margin: '18px 0 6px', fontSize: 13, fontWeight: 600 }}>Что мы делаем</h3>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--text-2)', lineHeight: 1.6 }}>
              <li>Скрываем материал на время рассмотрения</li>
              <li>Ведём аудит-журнал каждого решения (append-only)</li>
              <li>Сохраняем удалённое содержимое 90 дней для запросов следствия</li>
              <li>При подтверждении — удаляем, при необходимости блокируем учётную запись и сохраняем доказательную базу</li>
            </ul>

            <h3 style={{ margin: '18px 0 6px', fontSize: 13, fontWeight: 600 }}>Что нам нужно от вас</h3>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--text-2)', lineHeight: 1.6 }}>
              <li>Прямая ссылка на материал (URL поста, канала или сообщения)</li>
              <li>Описание характера нарушения</li>
              <li>Для официальных запросов — реквизиты дела или ссылка на нормативный акт</li>
            </ul>

            <p style={{ margin: '22px 0 0', fontSize: 12, color: 'var(--text-3)', lineHeight: 1.5 }}>
              Платформа функционирует как организатор распространения информации. Все действия модерации
              протоколируются и могут быть представлены по запросу уполномоченных органов в рамках действующего
              законодательства Российской Федерации.
            </p>
          </section>

          {/* ── Форма ── */}
          <section style={{
            background: 'var(--surface-2)',
            border: '1px solid var(--border-md)',
            borderRadius: 14,
            padding: 24,
          }}>
            {status === 'success' && ticket ? (
              <div style={{ textAlign: 'center', padding: '20px 0' }}>
                <div style={{
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  width: 56, height: 56, borderRadius: '50%',
                  background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.25)',
                  marginBottom: 16,
                }}>
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="var(--online)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                </div>
                <h2 style={{ margin: '0 0 10px', fontSize: 18, fontFamily: 'var(--font-display)' }}>Жалоба принята</h2>
                <p style={{ margin: '0 0 6px', fontSize: 14, color: 'var(--text-2)' }}>Номер обращения:</p>
                <p style={{ margin: '0 0 18px', fontSize: 18, fontWeight: 600, color: 'var(--accent)', fontFamily: 'monospace' }}>
                  {ticket.ticket_id}
                </p>
                <p style={{ margin: '0 0 24px', fontSize: 13, color: 'var(--text-3)', lineHeight: 1.5 }}>
                  Сохраните номер для дальнейшей переписки. Подтверждение отправлено на указанный email.
                </p>
                <Link to="/" style={{
                  display: 'inline-block',
                  padding: '10px 20px', borderRadius: 10, fontSize: 13, fontWeight: 500,
                  background: 'var(--surface-3)', border: '1px solid var(--border-md)',
                  color: 'var(--text-2)', textDecoration: 'none',
                }}>
                  На главную
                </Link>
              </div>
            ) : (
              <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <Field label="Email *">
                  <Input type="email" required value={form.reporter_email} onChange={update('reporter_email')} placeholder="you@example.com" />
                </Field>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                  <Field label="Имя">
                    <Input value={form.reporter_name} onChange={update('reporter_name')} />
                  </Field>
                  <Field label="Организация">
                    <Input value={form.reporter_organization} onChange={update('reporter_organization')} placeholder="Опционально" />
                  </Field>
                </div>
                <Field label="Категория *">
                  <select
                    required
                    value={form.category}
                    onChange={update('category')}
                    style={selectStyle}
                  >
                    <option value="" disabled>Выберите категорию</option>
                    {CATEGORIES.map(c => (
                      <option key={c.key} value={c.key}>
                        {c.priority ? '[ПРИОРИТЕТ] ' : ''}{c.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Ссылка на материал">
                  <Input value={form.target_url} onChange={update('target_url')} placeholder="https://axon.example.test/chats/channel/…" />
                </Field>
                <Field label="Описание *" hint="Минимум 10 символов. Изложите суть нарушения, реквизиты дела для официальных запросов.">
                  <textarea
                    required
                    rows={5}
                    minLength={10}
                    maxLength={10000}
                    value={form.description}
                    onChange={update('description')}
                    style={{ ...inputStyle, resize: 'vertical', minHeight: 100, fontFamily: 'var(--font-ui)' }}
                  />
                </Field>
                <Field label="Дополнительные доказательства">
                  <Input value={form.evidence_url} onChange={update('evidence_url')} placeholder="https://… (опционально)" />
                </Field>

                {status === 'error' && (
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--danger)' }}>{error}</p>
                )}

                <button
                  type="submit"
                  disabled={status === 'loading'}
                  style={{
                    marginTop: 4,
                    padding: '11px 20px', borderRadius: 10,
                    fontSize: 14, fontWeight: 600,
                    background: 'var(--accent)',
                    border: 'none',
                    color: '#fff',
                    cursor: status === 'loading' ? 'not-allowed' : 'pointer',
                    opacity: status === 'loading' ? 0.6 : 1,
                    transition: 'opacity 0.13s',
                  }}
                >
                  {status === 'loading' ? 'Отправляем…' : 'Отправить жалобу'}
                </button>
                <p style={{ margin: 0, fontSize: 11, color: 'var(--text-3)', lineHeight: 1.5 }}>
                  Отправляя форму, вы подтверждаете, что предоставленная информация соответствует
                  действительности. Заведомо ложные обращения преследуются по ст. 306 УК РФ.
                </p>
              </form>
            )}
          </section>
        </div>
      </div>
      <style>{`
        @media (max-width: 800px) {
          .abuse-grid { grid-template-columns: minmax(0, 1fr) !important; }
        }
      `}</style>
    </div>
  )
}

const inputStyle = {
  width: '100%', boxSizing: 'border-box',
  background: 'var(--surface-3)',
  border: '1px solid var(--border-md)',
  borderRadius: 9, padding: '10px 12px',
  color: 'var(--text-1)', fontSize: 13,
  outline: 'none', transition: 'border-color 0.15s',
}
const selectStyle = { ...inputStyle, appearance: 'none', cursor: 'pointer' }

function Input(props) {
  return (
    <input
      {...props}
      style={inputStyle}
      onFocus={e => { e.target.style.borderColor = 'var(--accent)' }}
      onBlur={e => { e.target.style.borderColor = 'var(--border-md)' }}
    />
  )
}

function Field({ label, hint, children }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</span>
      {children}
      {hint && <span style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>{hint}</span>}
    </label>
  )
}
