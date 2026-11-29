import { useState } from 'react'
import { useTranslation } from 'react-i18next'

export default function CreatePollModal({ onClose, onSubmit }) {
  const { t } = useTranslation()
  const [question, setQuestion]         = useState('')
  const [options, setOptions]           = useState(['', ''])
  const [isAnonymous, setIsAnonymous]   = useState(false)
  const [multiChoice, setMultiChoice]   = useState(false)
  const [error, setError]               = useState('')
  const [loading, setLoading]           = useState(false)

  const inputStyle = {
    background: 'var(--surface-2)',
    border: '1px solid var(--border-md)',
    color: 'var(--text-1)',
    padding: '10px 14px',
    fontFamily: 'var(--font-ui)',
  }
  const focusStyle = { borderColor: 'var(--accent)', boxShadow: '0 0 0 3px var(--accent-lo)' }
  const blurStyle  = { borderColor: 'var(--border-md)', boxShadow: 'none' }

  const updateOption = (i, val) => setOptions(prev => prev.map((o, idx) => idx === i ? val : o))
  const addOption    = () => { if (options.length < 10) setOptions(prev => [...prev, '']) }
  const removeOption = (i) => { if (options.length > 2) setOptions(prev => prev.filter((_, idx) => idx !== i)) }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    if (!question.trim()) return setError(t('poll.questionRequired'))
    const filtered = options.map(o => o.trim()).filter(Boolean)
    if (filtered.length < 2) return setError(t('poll.minOptions'))

    setLoading(true)
    try {
      await onSubmit({ question: question.trim(), options: filtered, is_anonymous: isAnonymous, multiple_choice: multiChoice })
      onClose()
    } catch (err) {
      setError(err?.response?.data?.error || t('poll.failed'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.72)', backdropFilter: 'blur(4px)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        className="w-full max-w-md mx-4 rounded-2xl p-6 flex flex-col gap-5"
        style={{ background: 'var(--surface-1)', border: '1px solid var(--border-md)', boxShadow: 'var(--shadow-lg)', maxHeight: '90vh', overflowY: 'auto' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 700, color: 'var(--text-1)' }}>
            {t('poll.title')}
          </h2>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
            style={{ color: 'var(--text-3)', background: 'var(--surface-2)' }}
            onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-3)'; e.currentTarget.style.color = 'var(--text-1)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-3)' }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {/* Question */}
          <div className="flex flex-col gap-1.5">
            <label style={{ fontSize: 12, color: 'var(--text-2)', fontWeight: 500 }}>{t('poll.question')}</label>
            <input
              type="text"
              value={question}
              onChange={e => setQuestion(e.target.value)}
              placeholder={t('poll.questionPlaceholder')}
              maxLength={200}
              className="rounded-xl outline-none text-sm w-full"
              style={inputStyle}
              onFocus={e => Object.assign(e.target.style, focusStyle)}
              onBlur={e  => Object.assign(e.target.style, blurStyle)}
            />
          </div>

          {/* Options */}
          <div className="flex flex-col gap-2">
            <label style={{ fontSize: 12, color: 'var(--text-2)', fontWeight: 500 }}>{t('poll.options')}</label>
            {options.map((opt, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  type="text"
                  value={opt}
                  onChange={e => updateOption(i, e.target.value)}
                  placeholder={t('poll.optionPlaceholder', { n: i + 1 })}
                  maxLength={100}
                  className="rounded-xl outline-none text-sm flex-1"
                  style={inputStyle}
                  onFocus={e => Object.assign(e.target.style, focusStyle)}
                  onBlur={e  => Object.assign(e.target.style, blurStyle)}
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => removeOption(i)}
                    className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors"
                    style={{ color: 'var(--text-3)', background: 'var(--surface-2)' }}
                    onMouseEnter={e => { e.currentTarget.style.color = 'var(--danger)'; e.currentTarget.style.background = 'var(--surface-3)' }}
                    onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-3)'; e.currentTarget.style.background = 'var(--surface-2)' }}
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>
            ))}
            {options.length < 10 && (
              <button
                type="button"
                onClick={addOption}
                className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition-colors w-full"
                style={{ color: 'var(--accent)', background: 'var(--accent-lo)', border: '1px dashed var(--accent)', fontFamily: 'var(--font-ui)' }}
                onMouseEnter={e => { e.currentTarget.style.opacity = '0.8' }}
                onMouseLeave={e => { e.currentTarget.style.opacity = '1' }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
                </svg>
                {t('poll.addOption')}
              </button>
            )}
          </div>

          {/* Toggles */}
          <div className="flex flex-col gap-3">
            <ToggleRow
              label={t('poll.anonymous')}
              hint={t('poll.anonymousHint')}
              checked={isAnonymous}
              onChange={setIsAnonymous}
            />
            <ToggleRow
              label={t('poll.multipleChoice')}
              hint={t('poll.multipleChoiceHint')}
              checked={multiChoice}
              onChange={setMultiChoice}
            />
          </div>

          {error && <p style={{ fontSize: 12, color: 'var(--danger)' }}>{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-xl text-sm font-semibold text-white transition-all hover:opacity-90 active:scale-95 disabled:opacity-50"
            style={{ background: 'var(--accent)' }}
          >
            {loading ? t('poll.creating') : t('poll.create')}
          </button>
        </form>
      </div>
    </div>
  )
}

function ToggleRow({ label, hint, checked, onChange }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <div style={{ fontSize: 13, color: 'var(--text-1)', fontWeight: 500 }}>{label}</div>
        {hint && <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{hint}</div>}
      </div>
      <button
        type="button"
        onClick={() => onChange(!checked)}
        className="shrink-0 relative rounded-full transition-colors"
        style={{
          width: 40, height: 22,
          background: checked ? 'var(--accent)' : 'var(--surface-3)',
          border: 'none', cursor: 'pointer',
        }}
      >
        <span
          className="absolute top-0.5 rounded-full transition-transform"
          style={{
            width: 18, height: 18,
            background: '#fff',
            left: 2,
            transform: checked ? 'translateX(18px)' : 'translateX(0)',
            boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
          }}
        />
      </button>
    </div>
  )
}
