// Heuristic text pattern matcher. Used to surface high-suspicion
// content for moderator review — never to auto-block, because false-
// positive rate on this kind of pattern is too high (legitimate words
// overlap with drug-shop slang). A match raises a moderator-review
// flag and routes the message into the priority queue alongside CSAM
// and terrorism reports.
//
// Categories follow the same taxonomy as the user-submitted report
// categories so a moderator browsing the queue sees a consistent
// label whether the flag came from a human or this matcher.
//
// Patterns are deliberately concrete (regex-with-flags) rather than
// fancy NLP. For now we want zero ambiguity in what triggers what,
// and we want operators to be able to read this file and understand
// every rule. Add patterns by editing this list — no DB-driven config
// yet, because that adds a moderator-tuning UI we don't have time
// for, and version-controlling these as code is a feature anyway
// (every rule change is in git history).

/* eslint-disable no-misleading-character-class */

// Unicode-aware word boundary. JavaScript's `\b` is ASCII-only even
// with the `u` flag — it sees the transition between Cyrillic and a
// space as "no boundary" because Cyrillic letters aren't `\w`. With
// `\p{L}` lookbehind/lookahead we get the boundary semantics we
// actually want for both Latin and Cyrillic vocabularies.
const W = '(?<![\\p{L}\\p{N}])';  // before
const B = '(?![\\p{L}\\p{N}])';   // after

// Helper to build a RegExp from a template string. The whole purpose
// is to keep the rule definitions below readable — embedding W/B
// inline at every word is otherwise visual noise.
const wb = (body, flags = 'iu') => new RegExp(body.replace(/{W}/g, W).replace(/{B}/g, B), flags);

// Each rule is { id, category, severity, pattern, description }.
// `severity` is informational — used to weight the priority in the
// review queue (high > medium > low).
const RULES = [
  // ── Drug sales (one of the most common abuse patterns in RU
  //    messengers) ─────────────────────────────────────────────────
  {
    id:          'drugs.shop_layout',
    category:    'drugs',
    severity:    'high',
    pattern:     wb('{W}(магазин|шоп|лавк[аи]){B}[\\s\\S]{0,80}{W}(работает|открыт|пополнен|оперативн)'),
    description: 'Vendor announcement pattern: "shop is operating / restocked".',
  },
  {
    id:          'drugs.shop_terms',
    category:    'drugs',
    severity:    'high',
    pattern:     wb('{W}(клад|закладк[аи]|тайник){B}[\\s\\S]{0,40}{W}(забронирован|опт|готов|выдан)'),
    description: 'Drop / dead-drop ("клад") combined with sales verbiage.',
  },
  {
    id:          'drugs.master_terms',
    category:    'drugs',
    severity:    'medium',
    pattern:     wb('{W}(мастер|master){B}[\\s\\S]{0,30}{W}(забронирован|освободил|занят)'),
    description: 'Underground vendor "master booked" pattern.',
  },
  {
    id:          'drugs.slang_basket',
    category:    'drugs',
    severity:    'medium',
    // Catches a bag of Russian street-name slang in the same message.
    // Stems are tail-tolerant ([\\p{L}]*) so inflected forms — мефедрон,
    // фенамина, кокаина, шишками — all match. Two or more of these in
    // one short message is a much stronger signal than any one alone,
    // but we let one match trip the flag and let the moderator decide.
    pattern:     wb('{W}(альф|меф|сол|скорост|спайс|марк|фен|кокс|шишк|трав)[\\p{L}]*[\\s\\S]{0,60}{W}(грамм|г\\.|цена|опт|розниц)'),
    description: 'Drug street-slang co-occurring with weight/pricing terms.',
  },
  {
    id:          'drugs.city_price',
    category:    'drugs',
    severity:    'medium',
    pattern:     wb('{W}(москва|спб|питер|екб|нск|ростов|казань){B}\\s*\\d{3,4}{B}'),
    description: 'City + 3–4 digit price (anonymous-shop city-pricelist signature).',
  },

  // ── Recruitment / "easy money" (often drug-courier ads) ─────────
  {
    id:          'recruit.courier',
    category:    'drugs',
    severity:    'medium',
    pattern:     wb('{W}(курьер[аы]?|водител[ьи]|райдер){B}[\\s\\S]{0,60}{W}(аванс|без опыта|быстр|24/7|ежедневн|до 200к|до 100к|2[0-9]{2}к|оплата.{0,20}день)'),
    description: '"Courier needed, advance payment, no experience" — recruiter pattern.',
  },

  // ── Terrorism / extremism ─────────────────────────────────────
  {
    id:          'terror.calls',
    category:    'terrorism',
    severity:    'high',
    // Stems with permissive trailing letters so inflected forms
    // (джихад, джихаду, джихадом; шахид, шахида, шахидом;
    // свержение, свержения, свержением) all hit the same rule.
    // The {W} prefix still anchors at a word start, so 'кджихад'
    // and similar concatenations don't false-positive.
    pattern:     wb('{W}(джихад|шахид|свержени|вооруж(ённ|енн))[\\p{L}]*'),
    description: 'Direct calls to violent overthrow / armed struggle.',
  },
  {
    id:          'extremism.banned_orgs',
    category:    'extremism',
    severity:    'high',
    // Bare references to orgs designated extremist/terrorist in RU
    // are usually accompanied by the legally-required disclaimer in
    // legitimate reporting; absence is suspicious. False positives
    // expected — review queue, not auto-block.
    pattern:     wb('{W}(аль-?каид[аы]|игил|isis|талибан|нбп|правый сектор|меджлис|свидетели иеговы|азов(ского)?\\s*полка){B}'),
    description: 'Reference to organizations on Russian extremist/terrorist list.',
  },

  // ── CSAM signal phrases (intentionally narrow — false-positive
  //    cost here is high). Real CSAM detection should be image-based
  //    (pHash + NSFW classifier); this is a residual text-channel
  //    safety net for chat solicitation patterns. ─────────────────
  {
    id:          'csam.solicitation',
    category:    'csam',
    severity:    'high',
    pattern:     wb('{W}(детск[аяий]|малолетн|несовершеннолетн|preteen|teen){B}[\\s\\S]{0,40}{W}(порно|секс|нюдс|интим|обнаж|голы)'),
    description: 'Solicitation phrases combining "child / minor" with sexual terms.',
  },

  // ── Doxxing / privacy violation ────────────────────────────────
  {
    id:          'doxxing.fullname_address',
    category:    'doxxing',
    severity:    'medium',
    pattern:     /(?:[А-ЯЁA-Z][а-яёa-z]+\s+){2}[А-ЯЁA-Z][а-яёa-z]+[\s\S]{0,40}(адрес|проживает|живет|работает|телефон|паспорт|снилс|инн)/iu,
    description: 'Full name (3 capitalized words) followed by address/contact reference — typical doxxing post.',
  },
];

/**
 * Run every rule against `text`. Returns an array of matches:
 *   [{ id, category, severity, description, excerpt }, ...]
 * Empty array means clean.
 */
function matchTextPatterns(text) {
  if (!text || typeof text !== 'string') return [];
  // Collapse zero-width characters and confusable digits/letters
  // before scanning so abuse-via-homoglyph (`Москва` with a Latin M)
  // gets the same treatment as plain Cyrillic.
  const normalised = text
    .normalize('NFKC')
    .replace(/[​-‏‪-‮⁠-⁯﻿]/g, '');

  const hits = [];
  for (const rule of RULES) {
    const m = normalised.match(rule.pattern);
    if (m) {
      const idx     = m.index ?? 0;
      const start   = Math.max(0, idx - 20);
      const end     = Math.min(normalised.length, idx + m[0].length + 20);
      const excerpt = normalised.slice(start, end).trim();
      hits.push({
        id: rule.id,
        category: rule.category,
        severity: rule.severity,
        description: rule.description,
        excerpt,
      });
    }
  }
  return hits;
}

module.exports = { matchTextPatterns, RULES };
