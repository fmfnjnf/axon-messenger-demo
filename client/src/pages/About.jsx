import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import './About.css'

// ── Marketing copy ──────────────────────────────────────────────────────
// Kept in this file (not in src/i18n/locales/*.json) because it's
// landing-page-specific narrative content — pulling 80+ marketing
// strings into the global locale files would balloon them with text
// that's never referenced anywhere else. The shape is identical
// between languages so the JSX can read fields blindly.
const COPY = {
  en: {
    nav: { features: 'Features', privacy: 'Privacy', signIn: 'Sign in', cta: 'Register' },
    hero: {
      eyebrow: 'v1.0 — out now',
      h1Pre: "Messaging that doesn't ask you to ",
      h1Em: 'settle.',
      vs: [
        { pre: 'Faster than ',     b: 'VK Messenger.' },
        { pre: 'More private than ', b: 'Yandex Messenger.' },
        { pre: 'Simpler than ',    b: 'VK Teams.' },
      ],
      btnPrimary: 'Create your account',
      btnGhost:   'Sign in',
      metaLead:   'Free',
      metaTail:   ' · No phone number · No ads',
    },
    chat: {
      online:  'online',
      latency: 'delivered in 142ms',
      bubbles: [
        'Hey! Did you push the auth fix?',
        'Yeah, just merged it',
        'Beautiful. Tests passing?',
        '110 of 110 ✨',
      ],
      input: 'Write a message…',
    },
    seeIt: {
      eyebrow:      'see it',
      titleA:       "Everything you'd expect from a real messenger.",
      titleB:       'No surprises in the wrong direction.',
      search:       'Search chats or people…',
      members:      '5 members · 3 online',
      day:          'Today',
      threadInput:  'Write a message…',
      list: [
        { name: 'Team Standup',     time: '9:43', preview: 'Маша: 110 of 110 ✨', badge: '2', active: true,  init: 'TS', grad: 'linear-gradient(135deg, #06b6d4, #3b82f6)' },
        { name: 'Маша Кузнецова',   time: '9:40', preview: 'typing…',                                       init: 'МК', grad: 'linear-gradient(135deg, #f59e0b, #ec4899)' },
        { name: 'Дизайн-команда',   time: '9:21', preview: 'Антон: новые макеты в figma',                   init: 'Д',  grad: 'linear-gradient(135deg, #10b981, #14b8a6)' },
        { name: 'Saved Messages',   time: 'Tue',  preview: 'checkout link, RFP draft, q4 plan…',            init: 'SM', grad: 'linear-gradient(135deg, #8b5cf6, #ec4899)' },
        { name: 'Алексей Куликов',  time: 'Mon',  preview: 'спс, завтра в 11',                              init: 'АК', grad: 'linear-gradient(135deg, #ef4444, #f97316)' },
        { name: '#engineering',     time: 'Sun',  preview: 'Pinned: deployment runbook',                    init: '#',  grad: 'linear-gradient(135deg, #6366f1, #4f46e5)' },
      ],
      threadBubbles: [
        { side: 'them', text: 'Доброе утро, команда 👋' },
        { side: 'them', text: 'Готовимся к релизу?' },
        { side: 'me',   text: 'Auth fix только что ушёл в main', time: '9:42' },
        { side: 'them', text: 'Beautiful. Tests passing?' },
        { side: 'me',   text: '110 of 110 ✨', time: '9:43' },
      ],
    },
    why: {
      eyebrow: 'why AXON',
      title:   'Built for the way you actually use a messenger.',
      cells: [
        { h: 'Real-time, actually.',
          p: 'WebSocket sync, no polling fallbacks, no "delivered when the app reopens" surprises. Median round-trip is faster than your typing lag.',
          stat: '142', unit: 'ms median RTT', endA: 'you · client', endB: 'recipient · client' },
        { h: 'Private by design.',
          p: 'HTTPS in transit. Bcrypt-hashed credentials. JWT with rotating refresh tokens. Your data never crosses an ad network.' },
        { h: 'Groups in seconds.',
          p: 'Name it, add people, send.', more: '+24' },
        { h: 'Files of any kind.',
          p: 'Drop it, send it. No conversion, no upload limit games.' },
        { h: 'Anywhere you work.',
          p: 'Web, installable PWA, mobile. One conversation, every screen.' },
        { h: 'Channels, polls, threads.',
          p: 'Broadcast to thousands. Run a poll. Reply in a thread without burying the room.',
          poll: 'Will you ship by Friday?', votes: '42 votes' },
      ],
    },
    privacy: {
      eyebrow: 'privacy stance',
      h2A: "We don't know what you said.",
      h2B: "We don't ", h2Em: 'want', h2C: ' to.',
      pA: 'Most messengers say "private" and quietly mean "we have it, we just promise we won\'t peek." AXON is different about that.',
      pB: 'No ad SDKs. No third-party trackers. No analytics on your messages. The only thing we sell is the product.',
      footnote: 'Open-source · self-hostable · audit the server yourself',
      bullets: [
        { h: 'HTTPS only, everywhere.', p: 'TLS 1.3 between every client and server. No opt-out, no fallback.' },
        { h: 'No tracking, ever.',      p: "Zero ad SDKs. Zero third-party analytics. The site you're on right now doesn't even set a cookie." },
        { h: 'Delete actually deletes.',p: 'For-everyone delete is permanent on the server, not a hidden tombstone in the database.' },
        { h: 'Bring your own server.',  p: 'Self-host the whole stack on a $5 VPS. The codebase is yours to read, fork, and run.' },
      ],
    },
    strip: {
      steps: [
        { label: 'Sign up',         sub:  'email + password — that\'s it' },
        { label: 'Pick a @username',sub:  'friends find you, no phone needed' },
        { label: 'Start chatting',  subA: 'first message lands in ', subB: '~140ms' },
      ],
      cta: 'Begin',
    },
    footer: {
      tag: 'A real-time web messenger. Built in the open, runs on your infrastructure if you want it to.',
      cols: {
        product:   { h: 'Product',   items: ['Features', 'Privacy', 'Self-hosting', 'Changelog'] },
        resources: { h: 'Resources', items: ['Docs', 'API', 'GitHub', 'Status'] },
        company:   { h: 'Company',   items: ['About', 'Blog', 'Contact', 'Press kit'] },
        legal:     { h: 'Legal',     items: ['Terms', 'Privacy policy', 'Abuse policy', 'Imprint'] },
      },
      copyright: '© 2026 AXON · v1.0.4',
      status:    'All systems operational',
    },
  },

  ru: {
    nav: { features: 'Возможности', privacy: 'Приватность', signIn: 'Войти', cta: 'Регистрация' },
    hero: {
      eyebrow: 'v1.0 — уже доступно',
      h1Pre: 'Мессенджер, в котором не нужно ',
      h1Em:  'идти на компромиссы.',
      vs: [
        { pre: 'Быстрее, чем ',  b: 'VK Messenger.' },
        { pre: 'Приватнее, чем ', b: 'Yandex Messenger.' },
        { pre: 'Проще, чем ',    b: 'VK Teams.' },
      ],
      btnPrimary: 'Создать аккаунт',
      btnGhost:   'Войти',
      metaLead:   'Бесплатно',
      metaTail:   ' · Без номера телефона · Без рекламы',
    },
    chat: {
      online:  'в сети',
      latency: 'доставлено за 142мс',
      bubbles: [
        'Привет! Ты залил фикс авторизации?',
        'Да, только что смерджил',
        'Красота. Тесты проходят?',
        '110 из 110 ✨',
      ],
      input: 'Напишите сообщение…',
    },
    seeIt: {
      eyebrow:      'смотреть',
      titleA:       'Всё, чего ждёшь от настоящего мессенджера.',
      titleB:       'Без неприятных сюрпризов.',
      search:       'Найти чат или человека…',
      members:      '5 участников · 3 в сети',
      day:          'Сегодня',
      threadInput:  'Напишите сообщение…',
      list: [
        { name: 'Team Standup',     time: '9:43', preview: 'Маша: 110 из 110 ✨', badge: '2', active: true, init: 'TS', grad: 'linear-gradient(135deg, #06b6d4, #3b82f6)' },
        { name: 'Маша Кузнецова',   time: '9:40', preview: 'печатает…',                                     init: 'МК', grad: 'linear-gradient(135deg, #f59e0b, #ec4899)' },
        { name: 'Дизайн-команда',   time: '9:21', preview: 'Антон: новые макеты в figma',                   init: 'Д',  grad: 'linear-gradient(135deg, #10b981, #14b8a6)' },
        { name: 'Сохранённое',      time: 'Вт',   preview: 'ссылка на чек-аут, черновик RFP, план q4…',     init: 'СС', grad: 'linear-gradient(135deg, #8b5cf6, #ec4899)' },
        { name: 'Алексей Куликов',  time: 'Пн',   preview: 'спс, завтра в 11',                              init: 'АК', grad: 'linear-gradient(135deg, #ef4444, #f97316)' },
        { name: '#engineering',     time: 'Вс',   preview: 'Закреп: гайд по деплою',                        init: '#',  grad: 'linear-gradient(135deg, #6366f1, #4f46e5)' },
      ],
      threadBubbles: [
        { side: 'them', text: 'Доброе утро, команда 👋' },
        { side: 'them', text: 'Готовимся к релизу?' },
        { side: 'me',   text: 'Auth fix только что ушёл в main', time: '9:42' },
        { side: 'them', text: 'Красота. Тесты проходят?' },
        { side: 'me',   text: '110 из 110 ✨', time: '9:43' },
      ],
    },
    why: {
      eyebrow: 'почему AXON',
      title:   'Сделан так, как ты на самом деле пользуешься мессенджером.',
      cells: [
        { h: 'Real-time, по-настоящему.',
          p: 'WebSocket-синхронизация, без поллинга, без сюрпризов вроде «доставлено, когда приложение откроют». Медианный RTT быстрее, чем твоя задержка ввода.',
          stat: '142', unit: 'мс медианный RTT', endA: 'ты', endB: 'собеседник' },
        { h: 'Приватный по умолчанию.',
          p: 'HTTPS в транзите. Bcrypt для паролей. JWT с ротацией refresh-токенов. Твои данные не пересекают ни одну рекламную сеть.' },
        { h: 'Группы за секунды.',
          p: 'Назови, добавь людей, отправляй.', more: '+24' },
        { h: 'Любые файлы.',
          p: 'Перетащи и отправь. Без конвертации, без игр с лимитами.' },
        { h: 'Везде, где работаешь.',
          p: 'Веб, устанавливаемое PWA, мобильное. Один разговор на каждом экране.' },
        { h: 'Каналы, опросы, треды.',
          p: 'Рассылка тысячам. Опрос в пару кликов. Ответ в треде, не засоряя чат.',
          poll: 'Зарелизим к пятнице?', votes: '42 голоса' },
      ],
    },
    privacy: {
      eyebrow: 'политика приватности',
      h2A: 'Мы не знаем, что ты написал.',
      h2B: 'И не ', h2Em: 'хотим', h2C: ' знать.',
      pA: 'Большинство мессенджеров говорят «приватно» и тихо имеют в виду «у нас всё есть, просто обещаем не подсматривать». AXON работает иначе.',
      pB: 'Никаких рекламных SDK. Никаких сторонних трекеров. Никакой аналитики по сообщениям. Единственное, что мы продаём — это продукт.',
      footnote: 'Открытый код · self-hosted · аудит сервера на твоей стороне',
      bullets: [
        { h: 'HTTPS повсюду.',         p: 'TLS 1.3 между любым клиентом и сервером. Без опциональности, без фолбэков.' },
        { h: 'Никакого трекинга.',     p: 'Ноль рекламных SDK. Ноль сторонней аналитики. Сайт, на котором ты сейчас, даже cookie не ставит.' },
        { h: 'Удаление — это удаление.', p: '«Удалить у всех» навсегда уходит с сервера, а не превращается в скрытую запись в базе.' },
        { h: 'Свой сервер.',           p: 'Развернёшь весь стек на VPS за $5. Код твой — читай, форкай, запускай.' },
      ],
    },
    strip: {
      steps: [
        { label: 'Регистрация',     sub:  'почта и пароль — этого достаточно' },
        { label: 'Возьми @юзернейм', sub:  'друзья находят тебя без телефона' },
        { label: 'Пиши',            subA: 'первое сообщение долетает за ', subB: '~140мс' },
      ],
      cta: 'Начать',
    },
    footer: {
      tag: 'Веб-мессенджер с настоящим real-time. Сделан в открытую, запускается на твоей инфраструктуре, если захочешь.',
      cols: {
        product:   { h: 'Продукт',     items: ['Возможности', 'Приватность', 'Self-hosting', 'Changelog'] },
        resources: { h: 'Ресурсы',     items: ['Документация', 'API', 'GitHub', 'Статус'] },
        company:   { h: 'Компания',    items: ['О нас', 'Блог', 'Контакты', 'Пресс-кит'] },
        legal:     { h: 'Юридическое', items: ['Условия', 'Политика приватности', 'Жалобы', 'Реквизиты'] },
      },
      copyright: '© 2026 AXON · v1.0.4',
      status:    'Все системы работают',
    },
  },
}

export default function About() {
  const { i18n } = useTranslation()
  const chatBodyRef = useRef(null)

  useEffect(() => {
    // Reveal-on-scroll. The mockup uses a CSS-class swap (.reveal → .in)
    // toggled by an IntersectionObserver — keeping that pattern means
    // staggered reveals are just `transition-delay` inline styles, no
    // framer-motion variant authoring per element.
    const els = document.querySelectorAll('.about-page .reveal')
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add('in')
            io.unobserve(e.target)
          }
        }
      },
      { rootMargin: '-60px' }
    )
    els.forEach((el) => io.observe(el))

    // Hero reveals fire immediately so above-the-fold content doesn't
    // wait for a scroll that may never come.
    document
      .querySelectorAll('.about-page .hero .reveal')
      .forEach((el) => requestAnimationFrame(() => el.classList.add('in')))

    // Chat-demo replay loop. Every ~6.5s we restart each bubble and the
    // typing row from frame 0 of `about-bubbleIn`. We toggle ONLY the
    // `animation-name` longhand (not the `animation` shorthand): each
    // bubble has its stagger encoded as inline `animation-delay` set by
    // React, and resetting the shorthand would clobber that — making
    // every bubble fire simultaneously after the first replay.
    const replay = setInterval(() => {
      const body = chatBodyRef.current
      if (!body) return
      body.querySelectorAll('.bubble, .typing-row').forEach((el) => {
        el.style.animationName = 'none'
        // Force reflow so the next frame restarts the animation.
        void el.offsetHeight
        el.style.animationName = ''
      })
    }, 6500)

    return () => {
      io.disconnect()
      clearInterval(replay)
    }
  }, [])

  // i18n.language can be 'en', 'en-US', 'ru', 'ru-RU', etc. Normalize
  // to one of the COPY map keys; fall back to English for anything else.
  const lang = i18n.language?.startsWith('ru') ? 'ru' : 'en'
  const c = COPY[lang]
  const currentLang = lang.toUpperCase()

  return (
    <main
      className="about-page flex-1 overflow-y-auto"
      style={{ background: 'var(--bg)' }}
    >
      <div className="page-bg" aria-hidden="true" />

      <div className="page-content">
        {/* ── Marketing nav ─────────────────────────────────────────── */}
        <nav className="nav">
          <div className="brand">
            <span aria-label="AXON">AXON</span>
          </div>
          <div className="nav-right">
            <a href="#features">{c.nav.features}</a>
            <a href="#privacy">{c.nav.privacy}</a>
            <a href="#" className="lang" aria-label={`Language: ${currentLang}`} onClick={(e) => e.preventDefault()}>
              <span className="pip" />
              {currentLang}
            </a>
            <Link to="/login">{c.nav.signIn}</Link>
            <Link to="/register" className="cta">{c.nav.cta}</Link>
          </div>
        </nav>

        {/* ── Hero ──────────────────────────────────────────────────── */}
        <section className="hero">
          <div className="hero-copy">
            <span className="hero-eyebrow reveal">
              <span className="dot" />
              {c.hero.eyebrow}
            </span>

            <h1 className="reveal" style={{ transitionDelay: '0.05s' }}>
              {c.hero.h1Pre}<em>{c.hero.h1Em}</em>
            </h1>

            <ul className="vs-list reveal" style={{ transitionDelay: '0.15s' }}>
              {c.hero.vs.map((row, i) => (
                <li key={i}><span className="gt">›</span> {row.pre}<b>{row.b}</b></li>
              ))}
            </ul>

            <div className="hero-actions reveal" style={{ transitionDelay: '0.25s' }}>
              <Link to="/register" className="btn btn-primary">
                {c.hero.btnPrimary}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12h14M13 5l7 7-7 7" />
                </svg>
              </Link>
              <Link to="/login" className="btn btn-ghost">{c.hero.btnGhost}</Link>
              <span className="meta"><b>{c.hero.metaLead}</b>{c.hero.metaTail}</span>
            </div>
          </div>

          {/* ── Live chat demo (right column) ───────────────────────── */}
          <div className="chat-demo reveal" style={{ transitionDelay: '0.35s' }} aria-label="Live chat preview">
            <div className="latency-badge">
              <span className="pulse" />
              {c.chat.latency}
            </div>

            <div className="chat-head">
              <div className="chat-avatar">МК</div>
              <div className="who">
                <div className="name">Маша Кузнецова</div>
                <div className="status"><span className="pip" />{c.chat.online}</div>
              </div>
            </div>

            <div className="chat-body" ref={chatBodyRef}>
              <div className="bubble them" style={{ animationDelay: '0s' }}>
                {c.chat.bubbles[0]}
              </div>
              <div className="bubble me" style={{ animationDelay: '0.7s' }}>
                {c.chat.bubbles[1]}
                <span className="time">9:42 <span className="ticks">✓✓</span></span>
              </div>
              <div className="bubble them" style={{ animationDelay: '1.4s' }}>
                {c.chat.bubbles[2]}
              </div>
              <div className="bubble me" style={{ animationDelay: '2.1s' }}>
                {c.chat.bubbles[3]}
                <span className="time">9:43 <span className="ticks">✓✓</span></span>
              </div>
              <div className="typing-row">
                <div className="typing"><span /><span /><span /></div>
              </div>
            </div>

            <div className="chat-input">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" />
              </svg>
              {c.chat.input}
              <div className="send">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12h14M13 5l7 7-7 7" />
                </svg>
              </div>
            </div>
          </div>
        </section>

        {/* ── Product showcase (browser frame) ──────────────────────── */}
        <section className="section" id="see-it">
          <div className="section-head reveal">
            <p className="section-eyebrow">{c.seeIt.eyebrow}</p>
            <h2 className="section-title">
              {c.seeIt.titleA}<br />
              <span style={{ color: 'var(--text-2)' }}>{c.seeIt.titleB}</span>
            </h2>
          </div>

          <div className="showcase reveal">
            <div className="browser-bar">
              <div className="browser-dots"><span /><span /><span /></div>
              <div className="browser-url">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="11" width="18" height="11" rx="2" />
                  <path d="M7 11V7a5 5 0 0110 0v4" />
                </svg>
                <span className="url-text">axon.app/chat/team-standup</span>
              </div>
              <div className="browser-spacer" />
            </div>

            <div className="app">
              <aside className="sidebar">
                <div className="sidebar-search">
                  <div>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="11" cy="11" r="7" />
                      <path d="M21 21l-4.3-4.3" />
                    </svg>
                    {c.seeIt.search}
                  </div>
                </div>
                <div className="chat-list">
                  {c.seeIt.list.map((row, i) => (
                    <div key={i} className={`chat-row${row.active ? ' active' : ''}`}>
                      <div className="av" style={{ background: row.grad }}>{row.init}</div>
                      <div className="body">
                        <div className="top">
                          <span className="name">{row.name}</span>
                          <span className="time">{row.time}</span>
                        </div>
                        {row.badge ? (
                          <div className="preview" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>{row.preview}</span>
                            <span className="badge">{row.badge}</span>
                          </div>
                        ) : (
                          <div className="preview">{row.preview}</div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </aside>

              <main className="thread">
                <div className="thread-head">
                  <div className="av">TS</div>
                  <div className="info">
                    <div className="name">Team Standup</div>
                    <div className="sub">{c.seeIt.members}</div>
                  </div>
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: 14, color: 'var(--text-3)' }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="11" cy="11" r="7" />
                      <path d="M21 21l-4.3-4.3" />
                    </svg>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M22 11.08V12a10 10 0 11-5.93-9.14" />
                      <path d="M22 4L12 14.01l-3-3" />
                    </svg>
                  </div>
                </div>
                <div className="thread-body">
                  <div className="day-divider">{c.seeIt.day}</div>
                  {c.seeIt.threadBubbles.map((b, i) => (
                    <div key={i} className={`bubble ${b.side}`}>
                      {b.text}
                      {b.time && <span className="time">{b.time} <span className="ticks">✓✓</span></span>}
                    </div>
                  ))}
                </div>
                <div className="thread-input">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" />
                  </svg>
                  {c.seeIt.threadInput}
                  <div className="send-btn">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12h14M13 5l7 7-7 7" />
                    </svg>
                  </div>
                </div>
              </main>
            </div>
          </div>
        </section>

        {/* ── Bento features ────────────────────────────────────────── */}
        <section className="section" id="features">
          <div className="section-head reveal">
            <p className="section-eyebrow">{c.why.eyebrow}</p>
            <h2 className="section-title">{c.why.title}</h2>
          </div>

          <div className="bento">
            <article className="cell cell-realtime reveal">
              <div>
                <h3>{c.why.cells[0].h}</h3>
                <p style={{ maxWidth: 380 }}>{c.why.cells[0].p}</p>
              </div>
              <div>
                <div className="top-stat">{c.why.cells[0].stat}<span className="unit">{c.why.cells[0].unit}</span></div>
                <div className="pipe-vis" />
                <div className="endpoints">
                  <span>{c.why.cells[0].endA}</span>
                  <span>{c.why.cells[0].endB}</span>
                </div>
              </div>
            </article>

            <article className="cell cell-encryption reveal" style={{ transitionDelay: '0.05s' }}>
              <div>
                <h3>{c.why.cells[1].h}</h3>
                <p>{c.why.cells[1].p}</p>
              </div>
              <div className="lock-art">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="11" width="18" height="11" rx="2" />
                  <path d="M7 11V7a5 5 0 0110 0v4" />
                </svg>
              </div>
            </article>

            <article className="cell cell-groups reveal" style={{ transitionDelay: '0.10s' }}>
              <h3>{c.why.cells[2].h}</h3>
              <p>{c.why.cells[2].p}</p>
              <div className="stack">
                <div className="av" style={{ background: 'linear-gradient(135deg, #f59e0b, #ec4899)' }}>МК</div>
                <div className="av" style={{ background: 'linear-gradient(135deg, #06b6d4, #3b82f6)' }}>A</div>
                <div className="av" style={{ background: 'linear-gradient(135deg, #10b981, #14b8a6)' }}>Д</div>
                <div className="av" style={{ background: 'linear-gradient(135deg, #8b5cf6, #ec4899)' }}>S</div>
                <div className="more">{c.why.cells[2].more}</div>
              </div>
            </article>

            <article className="cell cell-files reveal" style={{ transitionDelay: '0.15s' }}>
              <h3>{c.why.cells[3].h}</h3>
              <p>{c.why.cells[3].p}</p>
              <div className="pills">
                <span>.pdf</span>
                <span>.png</span>
                <span>.docx</span>
                <span>.zip</span>
                <span>.mov</span>
                <span>.psd</span>
                <span>.csv</span>
              </div>
            </article>

            <article className="cell cell-cross reveal" style={{ transitionDelay: '0.20s' }}>
              <div className="copy">
                <h3>{c.why.cells[4].h}</h3>
                <p>{c.why.cells[4].p}</p>
              </div>
              <div className="devices">
                <div className="device-frame desk"><div className="scr" /></div>
                <div className="device-frame tab"><div className="scr" /></div>
                <div className="device-frame phn"><div className="scr" /></div>
              </div>
            </article>

            <article className="cell cell-channels reveal" style={{ transitionDelay: '0.25s' }}>
              <h3>{c.why.cells[5].h}</h3>
              <p>{c.why.cells[5].p}</p>
              <div className="poll">
                <div className="row">
                  <span className="pip" />
                  <span className="q">{c.why.cells[5].poll}</span>
                  <span className="votes">{c.why.cells[5].votes}</span>
                </div>
                <div className="bar"><span /></div>
              </div>
            </article>
          </div>
        </section>

        {/* ── Privacy section ──────────────────────────────────────── */}
        <section className="privacy" id="privacy">
          <div className="privacy-card reveal">
            <div>
              <p className="section-eyebrow">{c.privacy.eyebrow}</p>
              <h2>
                {c.privacy.h2A}<br />
                {c.privacy.h2B}<em>{c.privacy.h2Em}</em>{c.privacy.h2C}
              </h2>
              <p>{c.privacy.pA}</p>
              <p>{c.privacy.pB}</p>
              <p className="footnote">{c.privacy.footnote}</p>
            </div>
            <ul className="privacy-bullets">
              <li>
                <span className="ico">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="11" width="18" height="11" rx="2" />
                    <path d="M7 11V7a5 5 0 0110 0v4" />
                  </svg>
                </span>
                <div>
                  <b>{c.privacy.bullets[0].h}</b>
                  <span>{c.privacy.bullets[0].p}</span>
                </div>
              </li>
              <li>
                <span className="ico">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z" />
                  </svg>
                </span>
                <div>
                  <b>{c.privacy.bullets[1].h}</b>
                  <span>{c.privacy.bullets[1].p}</span>
                </div>
              </li>
              <li>
                <span className="ico">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 12l2 2 4-4" />
                    <path d="M12 2l9 4v6c0 5-3.5 9-9 10-5.5-1-9-5-9-10V6l9-4z" />
                  </svg>
                </span>
                <div>
                  <b>{c.privacy.bullets[2].h}</b>
                  <span>{c.privacy.bullets[2].p}</span>
                </div>
              </li>
              <li>
                <span className="ico">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="16 18 22 12 16 6" />
                    <polyline points="8 6 2 12 8 18" />
                  </svg>
                </span>
                <div>
                  <b>{c.privacy.bullets[3].h}</b>
                  <span>{c.privacy.bullets[3].p}</span>
                </div>
              </li>
            </ul>
          </div>
        </section>

        {/* ── 30-second strip ──────────────────────────────────────── */}
        <section className="strip">
          <div className="strip-inner reveal">
            <div className="strip-step">
              <div className="num">01</div>
              <div>
                <div className="label">{c.strip.steps[0].label}</div>
                <div className="sub">{c.strip.steps[0].sub}</div>
              </div>
            </div>
            <div className="strip-step">
              <div className="num">02</div>
              <div>
                <div className="label">{c.strip.steps[1].label}</div>
                <div className="sub">{c.strip.steps[1].sub}</div>
              </div>
            </div>
            <div className="strip-step">
              <div className="num">03</div>
              <div>
                <div className="label">{c.strip.steps[2].label}</div>
                <div className="sub">
                  {c.strip.steps[2].subA}
                  <b style={{ color: 'var(--accent-hi)' }}>{c.strip.steps[2].subB}</b>
                </div>
              </div>
            </div>
            <Link to="/register" className="strip-cta">
              {c.strip.cta}
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12h14M13 5l7 7-7 7" />
              </svg>
            </Link>
          </div>
        </section>

        {/* ── Footer ────────────────────────────────────────────────── */}
        <footer className="footer">
          <div className="footer-inner">
            <div>
              <div className="footer-brand">AXON</div>
              <p className="footer-tag">{c.footer.tag}</p>
            </div>
            <div className="footer-col">
              <h4>{c.footer.cols.product.h}</h4>
              <a href="#features">{c.footer.cols.product.items[0]}</a>
              <a href="#privacy">{c.footer.cols.product.items[1]}</a>
              <a href="#">{c.footer.cols.product.items[2]}</a>
              <a href="#">{c.footer.cols.product.items[3]}</a>
            </div>
            <div className="footer-col">
              <h4>{c.footer.cols.resources.h}</h4>
              {c.footer.cols.resources.items.map((label, i) => (
                <a key={i} href="#">{label}</a>
              ))}
            </div>
            <div className="footer-col">
              <h4>{c.footer.cols.company.h}</h4>
              {c.footer.cols.company.items.map((label, i) => (
                <a key={i} href="#">{label}</a>
              ))}
            </div>
            <div className="footer-col">
              <h4>{c.footer.cols.legal.h}</h4>
              <Link to="/terms">{c.footer.cols.legal.items[0]}</Link>
              <Link to="/terms">{c.footer.cols.legal.items[1]}</Link>
              <Link to="/abuse">{c.footer.cols.legal.items[2]}</Link>
              <a href="#">{c.footer.cols.legal.items[3]}</a>
            </div>
          </div>
          <div className="footer-bottom">
            <span>{c.footer.copyright}</span>
            <span className="status"><span className="pip" />{c.footer.status}</span>
            <span className="langs">
              <a
                href="#"
                className={lang === 'en' ? 'on' : ''}
                onClick={(e) => { e.preventDefault(); i18n.changeLanguage('en') }}
              >EN</a>
              <a
                href="#"
                className={lang === 'ru' ? 'on' : ''}
                onClick={(e) => { e.preventDefault(); i18n.changeLanguage('ru') }}
              >RU</a>
            </span>
          </div>
        </footer>
      </div>
    </main>
  )
}
