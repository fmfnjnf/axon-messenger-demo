export default function FormInput({
  label,
  id,
  type = 'text',
  value,
  onChange,
  placeholder,
  error,
  rightElement,
  ...props
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label
          htmlFor={id}
          className="text-xs font-semibold uppercase tracking-widest"
          style={{ color: 'var(--text-3)', letterSpacing: '0.1em' }}
        >
          {label}
        </label>
      )}
      <div className="relative">
        <input
          id={id}
          type={type}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          className="w-full rounded-xl text-sm outline-none transition-all duration-150"
          style={{
            background: 'var(--surface-2)',
            border: `1px solid ${error ? 'var(--danger)' : 'var(--border-md)'}`,
            color: 'var(--text-1)',
            padding: rightElement ? '10px 40px 10px 14px' : '10px 14px',
            fontFamily: 'var(--font-ui)',
          }}
          onFocus={e => {
            e.target.style.borderColor = error ? 'var(--danger)' : 'var(--accent)'
            e.target.style.boxShadow = error
              ? '0 0 0 3px rgba(248,113,113,0.12)'
              : '0 0 0 3px var(--accent-lo)'
          }}
          onBlur={e => {
            e.target.style.borderColor = error ? 'var(--danger)' : 'var(--border-md)'
            e.target.style.boxShadow = 'none'
          }}
          {...props}
        />
        {rightElement && (
          <div className="absolute right-3 top-1/2 -translate-y-1/2">
            {rightElement}
          </div>
        )}
      </div>
      {error && (
        <span className="text-xs flex items-center gap-1" style={{ color: 'var(--danger)' }}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
            <path d="M6 1a5 5 0 100 10A5 5 0 006 1zm0 7.5a.75.75 0 110-1.5.75.75 0 010 1.5zm.5-3a.5.5 0 01-1 0V4a.5.5 0 011 0v1.5z"/>
          </svg>
          {error}
        </span>
      )}
    </div>
  )
}
