import { useNavigate, useParams } from 'react-router-dom'
import { resolveAvatarUrl, avatarClass, getInitials } from '../utils/avatar'

function BellOffIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
      <path d="M18.63 13A17.89 17.89 0 0 1 18 8"/>
      <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/>
      <path d="M18 8a6 6 0 0 0-9.33-5"/>
      <line x1="1" y1="1" x2="23" y2="23"/>
    </svg>
  )
}

export default function ChannelItem({ channel }) {
  const { channelId } = useParams()
  const navigate = useNavigate()
  const isActive = String(channelId) === String(channel.id)
  const isMutedUntil = channel.my_muted_until && new Date(channel.my_muted_until) > new Date()

  return (
    <button
      onClick={() => navigate(`/chats/channel/${channel.id}`)}
      className={`list-row-hover w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all duration-150 relative${isActive ? ' list-row-active' : ''}`}
      style={{
        background: isActive ? 'var(--surface-3)' : 'transparent',
        border: `1px solid ${isActive ? 'var(--border-md)' : 'transparent'}`,
      }}
      // Hover via CSS (.list-row-hover) — see index.css. JS handlers
      // fired on touch and stuck after a swipe-back gesture.
    >
      {isActive && (
        <div
          className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 rounded-r"
          style={{ background: 'var(--accent)' }}
        />
      )}

      <div
        className={`rounded-lg flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden ${avatarClass(channel.name)}`}
        style={{ width: 'var(--avatar-list)', height: 'var(--avatar-list)', fontSize: 14 }}
      >
        {resolveAvatarUrl(channel.avatar_url)
          ? <img src={resolveAvatarUrl(channel.avatar_url)} alt={channel.name} decoding="async" fetchPriority="high" className="w-full h-full object-cover" />
          : getInitials(channel.name)
        }
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span
            className="font-semibold truncate"
            style={{
              color: 'var(--text-1)',
              fontFamily: 'var(--font-ui)',
              fontSize: 'var(--fs-list-name)',
              lineHeight: 1.25,
              letterSpacing: '-0.01em',
            }}
          >
            {channel.name}
          </span>
          {/* megaphone icon */}
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" className="shrink-0">
            <path strokeLinecap="round" strokeLinejoin="round" d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
          </svg>
        </div>
        <span
          style={{
            fontSize: 'var(--fs-list-preview)',
            lineHeight: 1.3,
            color: 'var(--text-3)',
            display: 'inline-block',
            marginTop: 2,
          }}
        >
          {isMutedUntil
            ? <span className="flex items-center gap-1" style={{ color: 'var(--text-3)', opacity: 0.7 }}><BellOffIcon /> muted</span>
            : 'channel'}
        </span>
      </div>
    </button>
  )
}
