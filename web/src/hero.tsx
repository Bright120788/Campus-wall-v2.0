import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';

const SLIDES = [
  {
    key: 'voices',
    title: '在十一，听见每一种声音。',
    text: '分享身边的校园生活。',
    accent: 'sky',
  },
  {
    key: 'nearby',
    title: '不是热搜，是身边。',
    text: '日常发现、校园活动和学习讨论。',
    accent: 'blue',
  },
  {
    key: 'together',
    title: '把问题说清楚，把彼此当同学。',
    text: '欢迎讨论不同的观点。',
    accent: 'ice',
  },
];

function CampusArt({ variant }: { variant: number }) {
  if (variant === 0) {
    return (
      <svg className="hero-art" viewBox="0 0 560 340" role="img" aria-label="蓝天白云下的十一校园插画">
        <defs>
          <linearGradient id="sky-a" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#fafdff" />
            <stop offset="100%" stopColor="#d6ecfb" />
          </linearGradient>
          <linearGradient id="building-a" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#eaf5fc" />
          </linearGradient>
        </defs>
        <rect width="560" height="340" fill="url(#sky-a)" />
        <circle cx="445" cy="88" r="42" fill="#bfe5f8" opacity="0.9" />
        <path d="M0 255 Q120 210 235 250 T560 228 V340 H0 Z" fill="#c4e2f3" opacity="0.6" />
        <g fill="url(#building-a)" stroke="#c4dceb" strokeWidth="1.2">
          <rect x="82" y="128" width="208" height="132" rx="3" />
          <rect x="298" y="158" width="154" height="102" rx="3" />
          <path d="M68 128 H302 L185 88 Z" fill="#0b5f8e" />
          <path d="M185 88 V62 h34 v26" fill="#0b4f78" />
          <rect x="400" y="192" width="72" height="68" rx="2" fill="#eef8fe" opacity="0.95" />
        </g>
        <g fill="#4ea4cf" opacity="0.92">
          {[0, 1, 2].map((row) =>
            [0, 1, 2, 3, 4].map((col) => (
              <rect
                key={`${row}-${col}`}
                x={106 + col * 34}
                y={154 + row * 30}
                width="16"
                height="18"
                rx="1"
              />
            )),
          )}
        </g>
        <g fill="#7cc0e0" opacity="0.85">
          {[0, 1, 2].map((row) =>
            [0, 1, 2].map((col) => (
              <rect
                key={`b-${row}-${col}`}
                x={318 + col * 38}
                y={180 + row * 24}
                width="18"
                height="14"
                rx="1"
              />
            )),
          )}
        </g>
        <g fill="#2f7699">
          <path d="M52 300 v-64" stroke="#286785" strokeWidth="8" />
          <circle cx="52" cy="228" r="36" />
          <circle cx="30" cy="248" r="22" />
          <path d="M505 300 v-54" stroke="#286785" strokeWidth="7" />
          <circle cx="505" cy="236" r="30" />
        </g>
        <path d="M0 300 H560" stroke="#9bc7df" strokeWidth="2" />
        <g fill="#0b4f78">
          <circle cx="228" cy="291" r="6" />
          <path d="M228 291 v-34 l18 -2 v22" stroke="#0b4f78" strokeWidth="5" fill="none" />
          <circle cx="248" cy="276" r="5" />
          <circle cx="330" cy="286" r="5" />
          <path d="M330 286 v-24 l14 -2 v18" stroke="#0b4f78" strokeWidth="4" fill="none" />
        </g>
      </svg>
    );
  }
  if (variant === 1) {
    return (
      <svg className="hero-art" viewBox="0 0 560 340" role="img" aria-label="操场跑道的俯视插画">
        <defs>
          <linearGradient id="sky-b" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#f7fcff" />
            <stop offset="100%" stopColor="#d4eafb" />
          </linearGradient>
        </defs>
        <rect width="560" height="340" fill="url(#sky-b)" />
        <circle cx="448" cy="74" r="38" fill="#a9d9f2" opacity="0.9" />
        <g transform="translate(280 178) rotate(-18)">
          <rect x="-235" y="-108" width="470" height="216" rx="108" fill="#0b5f8e" />
          <rect x="-218" y="-91" width="436" height="182" rx="91" fill="#ffffff" />
          <rect x="-198" y="-71" width="396" height="142" rx="71" fill="#cfe9f7" />
          <path d="M-198 0 H198" stroke="#ffffff" strokeWidth="1.5" strokeDasharray="8 8" />
          <circle cx="0" cy="0" r="34" fill="none" stroke="#ffffff" strokeWidth="1.5" />
        </g>
        <g stroke="#0b4f78" strokeWidth="3" fill="none" opacity="0.75">
          <path d="M96 290 q38 -22 78 0 t78 0" />
          <path d="M330 304 q28 -16 58 0 t58 0" />
        </g>
        <g fill="#0b4f78">
          <circle cx="410" cy="250" r="6" />
          <path d="M410 250 v-40 l16 -3 v28" stroke="#0b4f78" strokeWidth="5" fill="none" />
          <circle cx="426" cy="232" r="5" />
        </g>
        <g fill="#ffffff" opacity="0.95">
          <circle cx="108" cy="96" r="12" />
          <circle cx="144" cy="128" r="7" />
        </g>
      </svg>
    );
  }
  return (
    <svg className="hero-art" viewBox="0 0 560 340" role="img" aria-label="蓝白图书馆与树影的插画">
      <defs>
        <linearGradient id="sky-c" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#e0f1fc" />
        </linearGradient>
        <linearGradient id="lib-c" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#e8f4fc" />
        </linearGradient>
      </defs>
      <rect width="560" height="340" fill="url(#sky-c)" />
      <circle cx="112" cy="74" r="38" fill="#b9e2f6" opacity="0.85" />
      <path d="M0 280 Q130 244 260 276 T560 250 V340 H0 Z" fill="#c4e3f4" opacity="0.75" />
      <g stroke="#c2dbea" strokeWidth="1.2">
        <rect x="160" y="136" width="250" height="132" fill="url(#lib-c)" />
        <path d="M142 136 H428 L294 92 Z" fill="#0b5f8e" />
        <rect x="282" y="72" width="24" height="22" fill="#0b4f78" />
        <g fill="#8ecae8" stroke="none">
          {[0, 1, 2, 3].map((i) => (
            <rect key={i} x={184 + i * 54} y="168" width="24" height="42" rx="2" />
          ))}
        </g>
        <rect x="262" y="214" width="44" height="54" fill="#0b4f78" />
        <rect x="150" y="128" width="270" height="6" fill="#ffffff" opacity="0.9" />
      </g>
      <g fill="#3b82a6">
        <path d="M80 292 v-72" stroke="#2f7495" strokeWidth="9" />
        <circle cx="80" cy="206" r="42" />
        <circle cx="54" cy="228" r="24" />
        <path d="M468 292 v-60" stroke="#2f7495" strokeWidth="8" />
        <circle cx="468" cy="220" r="34" />
      </g>
      <g fill="#ffffff" opacity="0.95">
        <path d="M418 96 q10 -18 20 0 q-10 -6 -20 0" />
        <path d="M444 112 q7 -13 14 0 q-7 -4 -14 0" />
      </g>
      <path d="M0 292 H560" stroke="#a4cde3" strokeWidth="2" />
    </svg>
  );
}

export function HeroCarousel({ actions }: { actions?: ReactNode }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const regionRef = useRef<HTMLElement>(null);

  const go = useCallback((next: number) => {
    setIndex((next + SLIDES.length) % SLIDES.length);
  }, []);

  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || paused) return;
    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % SLIDES.length);
    }, 7000);
    return () => window.clearInterval(timer);
  }, [paused, index]);

  return (
    <section
      ref={regionRef}
      className="hero"
      aria-roledescription="轮播"
      aria-label="校园墙头图"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') go(index - 1);
        if (event.key === 'ArrowRight') go(index + 1);
      }}
    >
      <div className="hero__texture" aria-hidden="true" />
      {SLIDES.map((slide, slideIndex) => (
        <div
          key={slide.key}
          className={`hero__slide hero__slide--${slide.accent} ${slideIndex === index ? 'is-active' : ''}`}
          aria-hidden={slideIndex !== index}
        >
          <div className="hero__copy">
            <h1>{slide.title}</h1>
            <p>{slide.text}</p>
          </div>
          <div className="hero__visual">
            <CampusArt variant={slideIndex} />
            <span className="hero__stamp" aria-hidden="true">
              十一
            </span>
          </div>
        </div>
      ))}

      {actions ? <div className="hero__actions">{actions}</div> : null}
      <div className="hero__controls">
        <div className="hero__dots" role="tablist" aria-label="切换头图">
          {SLIDES.map((slide, dotIndex) => (
            <button
              key={slide.key}
              type="button"
              role="tab"
              aria-selected={dotIndex === index}
              aria-label={`第 ${dotIndex + 1} 张：${slide.title}`}
              className={`hero__dot ${dotIndex === index ? 'is-active' : ''}`}
              onClick={() => go(dotIndex)}
            />
          ))}
        </div>
        <div className="hero__arrows">
          <button type="button" className="hero__arrow" onClick={() => go(index - 1)} aria-label="上一张">
            <ArrowLeft size={17} />
          </button>
          <span className="hero__count">
            {String(index + 1).padStart(2, '0')} <i>/</i> {String(SLIDES.length).padStart(2, '0')}
          </span>
          <button type="button" className="hero__arrow" onClick={() => go(index + 1)} aria-label="下一张">
            <ArrowRight size={17} />
          </button>
        </div>
      </div>
    </section>
  );
}
