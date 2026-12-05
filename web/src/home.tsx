import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Clock3,
  Feather,
  Flame,
  MessageCircle,
  PenLine,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { api, errorMessage, queryString } from './api';
import { useAuth } from './auth';
import { useMeta } from './meta';
import { HeroCarousel } from './hero';
import { PostComposer } from './compose';
import { PostCard } from './post-card';
import type { FeedResponse, RankingItem, TagCount } from './types';
import { EmptyState, Pagination, Spinner, SpinnerInline } from './ui';
import './home-feed.css';

function HeroActions() {
  return (
    <>
      <Link to="/login" className="btn btn--hero">
        登录后进入 <ArrowRight size={17} />
      </Link>
      <Link to="/register" className="btn btn--hero-ghost">
        我是新生，去注册
      </Link>
    </>
  );
}

function GuestGate() {
  return (
    <div className="guest-grid guest-grid--compact">
      <section className="guest-card" aria-labelledby="guest-title">
        <h2 id="guest-title">仅对十一同学开放</h2>
        <p>
          登录后查看校园动态。真名和学号不公开。
        </p>
        <div className="guest-card__actions">
          <Link to="/login" className="btn btn--primary">
            登录
          </Link>
          <Link to="/register" className="btn btn--ghost">
            用学号注册
          </Link>
        </div>
      </section>
    </div>
  );
}

const FEED_SECTIONS = [
  { label: '全部', tag: '' },
  { label: '校园生活', tag: '校园生活' },
  { label: '学习交流', tag: '学习' },
  { label: '校园活动', tag: '活动' },
];

function Sidebar() {
  const [ranking, setRanking] = useState<RankingItem[]>([]);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.get<{ items: RankingItem[] }>('/api/ranking?limit=6'),
      api.get<{ items: TagCount[] }>('/api/tags'),
    ])
      .then(([rankingData, tagData]) => {
        if (!active) return;
        setRanking(rankingData.items);
        setTags(tagData.items.slice(0, 10));
      })
      .catch(() => {
        // The sidebar is supplementary; the feed remains usable if it fails.
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  return (
    <aside className="sidebar" aria-label="侧栏">
      <section className="side-card">
        <header className="side-card__head">
          <h2>
            <Flame size={17} /> 校园热榜
          </h2>
          <Link to="/hot">全部</Link>
        </header>
        {loading ? (
          <div className="side-loading">
            <SpinnerInline /> 正在计算热度
          </div>
        ) : ranking.length ? (
          <ol className="rank-mini">
            {ranking.map((item) => (
              <li key={item.post.id}>
                <span className={`rank-mini__num ${item.rank <= 3 ? 'is-top' : ''}`}>{item.rank}</span>
                <Link to={`/post/${item.post.id}`}>{item.post.title}</Link>
                <small>{item.post.stats.likes} 喜欢</small>
              </li>
            ))}
          </ol>
        ) : (
          <p className="side-empty">公开帖子需有至少两位非作者同学互动才会上榜。</p>
        )}
      </section>

      <section className="side-card">
        <header className="side-card__head">
          <h2>
            <Sparkles size={17} /> 正在讨论
          </h2>
        </header>
        {tags.length ? (
          <div className="tag-cloud">
            {tags.map((tag) => (
              <Link key={tag.name} to={`/?tag=${encodeURIComponent(tag.name)}`} className="tag-cloud__item">
                #{tag.name}
                <small>{tag.count}</small>
              </Link>
            ))}
          </div>
        ) : (
          <p className="side-empty">标签会在这里慢慢长出来。</p>
        )}
      </section>

      <Link className="feed-guide-link" to="/guide">社区指南 <ArrowRight size={14} /></Link>
    </aside>
  );
}

export function HomePage() {
  const { user, loading: authLoading } = useAuth();
  const meta = useMeta();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const tag = params.get('tag') || '';
  const sort = params.get('sort') === 'hot' ? 'hot' : 'latest';
  const page = Math.max(1, Math.min(1000, Number.parseInt(params.get('page') || '1', 10) || 1));
  const setSort = (value: 'latest' | 'hot') => setParams((previous) => {
    const next = new URLSearchParams(previous);
    if (value === 'hot') next.set('sort', value); else next.delete('sort');
    next.delete('page');
    return next;
  });
  const setPage = (value: number) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    if (value > 1) next.set('page', String(value)); else next.delete('page');
    return next;
  });
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const [composerOpened, setComposerOpened] = useState(false);
  const quickPublishRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    document.title = tag ? `#${tag} · 十一校园墙` : '十一校园墙 · BNDS';
  }, [tag]);

  useEffect(() => {
    if (!user) {
      setFeed(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    api
      .get<FeedResponse>(`/api/feed${queryString({ sort, tag, page, pageSize: 10 })}`)
      .then((data) => {
        if (active) setFeed(data);
      })
      .catch((fetchError) => {
        if (active) setError(errorMessage(fetchError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user, sort, tag, page, refreshToken]);

  if (authLoading) {
    return (
      <div className="page-loading">
        <Spinner label="正在打开校园墙" />
      </div>
    );
  }

  if (!user && tag) {
    const next = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }

  return (
    <div className={`home-page${user ? ' home-page--member' : ''}`}>
      {!user && <div className="hero-wrap"><HeroCarousel actions={<HeroActions />} /></div>}

      <div className="page-container">
        {!user ? (
          <>
            <GuestGate />
            <section className="disclaimer-strip" aria-labelledby="home-disclaimer">
              <div className="disclaimer-strip__title">
                <ShieldCheck size={19} />
                <h2 id="home-disclaimer">免责声明</h2>
              </div>
              <p>{meta?.disclaimer.short || '校园墙是学生自建的交流空间，与学校官方无关。'}</p>
              <Link to="/disclaimer">查看全文 <ArrowRight size={14} /></Link>
            </section>
          </>
        ) : (
          <div className="home-grid">
            <section className="feed-column" aria-labelledby="feed-title">
              <details className="feed-quick-publish" ref={quickPublishRef} onToggle={(event) => {
                if (event.currentTarget.open) setComposerOpened(true);
              }}>
                <summary><PenLine size={17} aria-hidden="true" /> 快速发布</summary>
                {composerOpened && <PostComposer inline onPublished={() => {
                  if (quickPublishRef.current) {
                    quickPublishRef.current.open = false;
                    quickPublishRef.current.querySelector('summary')?.focus();
                  }
                  setParams((previous) => {
                    const next = new URLSearchParams(previous);
                    next.delete('page');
                    next.delete('sort');
                    return next;
                  });
                  setRefreshToken((value) => value + 1);
                }} />}
              </details>
              <div className="feed-heading"><h1 id="feed-title">校园动态</h1></div>
              <nav className="feed-sections" aria-label="校园动态板块">
                {FEED_SECTIONS.map((section) => (
                  <Link key={section.label} to={section.tag ? `/?tag=${encodeURIComponent(section.tag)}` : '/'} aria-current={tag === section.tag ? 'page' : undefined}>
                    {section.label}
                  </Link>
                ))}
              </nav>
              <div className="feed-toolbar">
                <div className="feed-tabs" role="group" aria-label="内容排序">
                  <button
                    type="button"
                    aria-pressed={sort === 'latest'}
                    className={sort === 'latest' ? 'is-active' : ''}
                    onClick={() => setSort('latest')}
                  >
                    <Clock3 size={16} /> 最新
                  </button>
                  <button
                    type="button"
                    aria-pressed={sort === 'hot'}
                    className={sort === 'hot' ? 'is-active' : ''}
                    onClick={() => setSort('hot')}
                  >
                    <Flame size={16} /> 热门
                  </button>
                </div>
              </div>

              {tag ? (
                <div className="active-filter">
                  <span>
                    正在浏览 <strong>#{tag}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = new URLSearchParams(params);
                      next.delete('tag');
                      next.delete('page');
                      setParams(next, { replace: true });
                    }}
                    aria-label="清除标签筛选"
                  >
                    <X size={14} /> 清除
                  </button>
                </div>
              ) : null}

              {error ? (
                <div className="notice notice--error">
                  <MessageCircle size={20} />
                  <div>
                    <strong>内容没有加载出来</strong>
                    <p>{error}</p>
                    <button
                      type="button"
                      className="btn btn--ghost btn--small"
                      onClick={() => setRefreshToken((value) => value + 1)}
                    >
                      再试一次
                    </button>
                  </div>
                </div>
              ) : null}

              {loading ? (
                <div className="feed-skeleton" aria-label="正在加载帖子">
                  {[0, 1, 2].map((item) => (
                    <div className="skeleton-card" key={item}>
                      <div className="skeleton-line skeleton-line--short" />
                      <div className="skeleton-line skeleton-line--title" />
                      <div className="skeleton-line" />
                      <div className="skeleton-line skeleton-line--medium" />
                    </div>
                  ))}
                </div>
              ) : feed?.items.length ? (
                <div className="post-list">
                  {feed.items.map((post) => (
                    <PostCard
                      key={post.id}
                      post={post}
                      onChange={(next) =>
                        setFeed((current) =>
                          current
                            ? {
                                ...current,
                                items: current.items.map((item) => (item.id === next.id ? next : item)),
                              }
                            : current,
                        )
                      }
                    />
                  ))}
                </div>
              ) : !error ? (
                <EmptyState
                  icon={<Feather size={22} />}
                  title={tag ? '这个标签下还没有帖子' : '墙上还很安静'}
                  description={sort === 'hot' ? '公开帖子需要至少两位非作者同学点赞、收藏或公开评论，才有资格上榜。' : undefined}
                  action={
                    <div className="feed-empty-actions">
                      {sort !== 'hot' && <Link to={tag ? `/new?tag=${encodeURIComponent(tag)}` : '/new'} className="btn btn--primary">
                        {tag ? `发第一条${tag}` : '写点什么'}
                      </Link>}
                      {(tag || sort === 'hot') && <Link to="/" className="btn btn--ghost">看看全部动态</Link>}
                    </div>
                  }
                />
              ) : null}

              {feed && !loading ? (
                <Pagination
                  page={feed.page}
                  totalPages={Math.max(1, Math.ceil(feed.total / feed.pageSize))}
                  onChange={setPage}
                />
              ) : null}
            </section>
            <Sidebar />
          </div>
        )}
      </div>
    </div>
  );
}
