import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Bookmark,
  Flame,
  Heart,
  LoaderCircle,
  MessageCircle,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { api, errorMessage } from './api';
import type { RankingItem } from './types';
import { Avatar, EmptyState, formatDateTime, relativeTime } from './ui';

export function HotPage() {
  const [items, setItems] = useState<RankingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  async function load(isRefresh = false) {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const data = await api.get<{ items: RankingItem[] }>('/api/ranking?limit=30');
      setItems(data.items);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    document.title = '热榜 · 十一校园墙';
    void load();
  }, []);

  const top = items.slice(0, 3);
  const rest = items.slice(3);

  return (
    <div className="page-container hot-page">
      <header className="hot-head">
        <div>
          <span className="eyebrow">WHAT'S WARMING UP</span>
          <h1>
            校园热榜 <Flame size={30} aria-hidden="true" />
          </h1>
          <p>不是全网热搜，是此刻十一校园里被认真讨论的事。热度会随时间自然衰减。</p>
        </div>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => void load(true)}
          disabled={refreshing}
        >
          <RefreshCw size={15} className={refreshing ? 'spin' : ''} />
          {refreshing ? '更新中' : '刷新榜单'}
        </button>
      </header>

      {loading ? (
        <div className="page-loading">
          <LoaderCircle className="spin" size={24} />
          <span>正在计算热度</span>
        </div>
      ) : error ? (
        <div className="state-card state-card--inline">
          <p>{error}</p>
          <button type="button" className="btn btn--primary btn--sm" onClick={() => void load()}>
            重试
          </button>
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="热榜还是空的"
          description="公开帖子至少需要两位作者以外的同学点赞、收藏或公开评论，才有资格上榜。刚发布的帖子可在首页「最新」查看。"
          action={
            <Link className="btn btn--primary btn--sm" to="/">
              查看最新动态
            </Link>
          }
        />
      ) : (
        <>
          <section className="podium" aria-label="热榜前三名">
            {top.map((item, index) => (
              <article className={`podium-card podium-card--${index + 1}`} key={item.post.id}>
                <div className="podium-card__rank">
                  <span>{String(item.rank).padStart(2, '0')}</span>
                  <small>{['冠军', '亚军', '季军'][index]}</small>
                </div>
                <Link to={`/post/${item.post.id}`} className="podium-card__title">
                  {item.post.title}
                </Link>
                <p>{item.post.excerpt}</p>
                <div className="podium-card__author">
                  {item.post.author ? (
                    <Link to={`/u/${item.post.author.id}`}>
                      <Avatar
                        nickname={item.post.author.nickname}
                        seed={item.post.author.avatarSeed}
                        avatarId={item.post.author.avatarId}
                        size={28}
                      />
                      <span>{item.post.author.nickname}</span>
                    </Link>
                  ) : (
                    <span>已注销</span>
                  )}
                  <span>{relativeTime(item.post.createdAt)}</span>
                </div>
                <div className="podium-card__stats">
                  <span className="heat-pill">
                    <TrendingUp size={14} /> {Math.round(item.score)} 热度
                  </span>
                  <span>
                    <Heart size={13} /> {item.post.stats.likes}
                  </span>
                  <span>
                    <MessageCircle size={13} /> {item.post.stats.comments}
                  </span>
                </div>
              </article>
            ))}
          </section>

          <div className="hot-layout">
            <main>
              <div className="section-heading">
                <div>
                  <span className="eyebrow">THE REST OF THE LIST</span>
                  <h2>继续往下看</h2>
                </div>
                <span className="section-heading__count">第 4–{items.length} 名</span>
              </div>
              <ol className="ranking-list">
                {rest.map((item) => (
                  <li key={item.post.id}>
                    <span className="ranking-list__rank">{String(item.rank).padStart(2, '0')}</span>
                    <div className="ranking-list__body">
                      <Link to={`/post/${item.post.id}`}>{item.post.title}</Link>
                      <p>{item.post.excerpt}</p>
                      <div className="ranking-list__meta">
                        {item.post.author ? (
                          <Link to={`/u/${item.post.author.id}`}>
                            {item.post.author.nickname}
                          </Link>
                        ) : (
                          <span>已注销</span>
                        )}
                        <span>{relativeTime(item.post.createdAt)}</span>
                        <span>
                          <Heart size={12} /> {item.post.stats.likes}
                        </span>
                        <span>
                          <MessageCircle size={12} /> {item.post.stats.comments}
                        </span>
                        <span>
                          <Bookmark size={12} /> {item.post.stats.bookmarks}
                        </span>
                      </div>
                    </div>
                    <div className="ranking-list__heat">
                      <strong>{Math.round(item.score)}</strong>
                      <span>热度</span>
                    </div>
                    <Link
                      className="ranking-list__open"
                      to={`/post/${item.post.id}`}
                      aria-label={`打开帖子：${item.post.title}`}
                    >
                      <ArrowUpRight size={17} />
                    </Link>
                  </li>
                ))}
              </ol>
            </main>

            <aside className="hot-aside">
              <section className="side-card">
                <h2>
                  <Sparkles size={16} /> 热度怎么算
                </h2>
                <p>
                  喜欢 × 3，评论 × 2，收藏 × 4，踩会略微减分。再按发布时间做衰减——新帖子更容易被看见。
                </p>
                <div className="formula">
                  <code>(喜欢×3 + 评论×2 + 收藏×4 − 踩 + 1) ÷ (小时数 + 2)^0.65</code>
                </div>
              </section>
              <section className="side-card side-card--muted">
                <h2>
                  <Flame size={16} /> 榜单说明
                </h2>
                <ul className="check-list">
                  <li>只统计公开帖子。</li>
                  <li>删除或设为仅自己可见后不再入榜。</li>
                  <li>不鼓励为了热度重复发帖或刷互动。</li>
                </ul>
              </section>
              <p className="hot-aside__stamp">更新于 {formatDateTime(new Date().toISOString(), true)}</p>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
