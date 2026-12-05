import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  CalendarDays,
  ChevronLeft,
  FileText,
  Heart,
  LoaderCircle,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { api, errorMessage } from './api';
import { useAuth } from './auth';
import { PostCard } from './post-card';
import { AvatarEditor, RelationshipActions, type Relationship } from './social';
import type { FeedResponse, Post, Profile } from './types';
import { Avatar, EmptyState, Pagination, formatDateTime } from './ui';

type ProfileUser = Profile['user'] & { avatarId: string | null; relationship: Relationship };

export function ProfilePage() {
  const { id } = useParams();
  return <ProfileContent key={id} id={id} />;
}

function ProfileContent({ id }: { id?: string }) {
  const { user, refresh } = useAuth();
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1);
  const [profile, setProfile] = useState<ProfileUser | null>(null);
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = profile ? `${profile.nickname}的主页 · 十一校园墙` : '同学主页 · 十一校园墙';
  }, [profile]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([
      api.get<{ user: ProfileUser }>(`/api/users/${id}`),
      api.get<FeedResponse>(`/api/users/${id}/posts?page=${page}&pageSize=8`),
    ])
      .then(([profileData, feedData]) => {
        if (cancelled) return;
        setProfile(profileData.user);
        setFeed(feedData);
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, page]);

  function updatePost(next: Post) {
    setFeed((current) =>
      current
        ? { ...current, items: current.items.map((item) => (item.id === next.id ? next : item)) }
        : current,
    );
  }

  if (loading && !profile) {
    return (
      <div className="page-container profile-page">
        <div className="profile-hero profile-hero--skeleton">
          <div className="skeleton skeleton--avatar" />
          <div className="skeleton skeleton--title" />
        </div>
        <div className="page-loading">
          <LoaderCircle className="spin" size={24} />
        </div>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="page-container narrow-page">
        <div className="state-card">
          <FileText size={30} />
          <h1>没有找到这位同学</h1>
          <p>{error || '这个主页可能不存在，或者账号已经被注销。'}</p>
          <Link className="btn btn--primary" to="/">
            回到首页
          </Link>
        </div>
      </div>
    );
  }

  const isMe = profile.isSelf || user?.id === profile.id;
  return (
    <div className="page-container profile-page">
      <Link className="back-link" to="/">
        <ChevronLeft size={15} /> 返回首页
      </Link>

      <header className="profile-hero">
        <div className="profile-hero__pattern" aria-hidden="true" />
        <div className="profile-hero__content">
          <div className="profile-hero__avatar">
            <Avatar nickname={profile.nickname} seed={profile.avatarSeed} avatarId={profile.avatarId} size={92} />
          </div>
          <div className="profile-hero__main">
            <div className="profile-hero__name">
              <h1>{profile.nickname}</h1>
              {profile.role === 'admin' ? (
                <span className="role-badge role-badge--admin">
                  <ShieldCheck size={13} /> 管理员
                </span>
              ) : null}
              {isMe ? <span className="role-badge">这是你</span> : null}
            </div>
            <p className="profile-hero__meta">
              <CalendarDays size={14} /> {formatDateTime(profile.createdAt).slice(0, 10)} 加入
              <span aria-hidden="true">·</span>
              <span>UID {profile.id}</span>
              <span aria-hidden="true">·</span>
              昵称发言，真名与学号不公开
            </p>
            <div className="profile-stats" aria-label="主页统计">
              <div>
                <strong>{profile.stats.posts}</strong>
                <span>帖子</span>
              </div>
              <div>
                <strong>{profile.stats.likes}</strong>
                <span>收到的喜欢</span>
              </div>
              <div>
                <strong>{profile.stats.comments}</strong>
                <span>评论</span>
              </div>
            </div>
          </div>
          {isMe ? (
            <div className="social-actions">
              {user?.status !== 'muted' && <AvatarEditor avatarId={profile.avatarId} onChange={(avatarId) => {
                setProfile((current) => current && { ...current, avatarId });
                void refresh();
              }} />}
              <Link className="btn btn--primary btn--sm" to="/new"><Sparkles size={15} /> 写新帖子</Link>
            </div>
          ) : <RelationshipActions id={profile.id} value={profile.relationship} showMessage={user?.status === 'active'}
            onChange={(relationship) => setProfile((current) => current && { ...current, relationship })} />}
        </div>
      </header>

      <div className="profile-body">
        <main>
          <div className="section-heading">
            <div>
              <span className="eyebrow">POSTS</span>
              <h2>{isMe ? '你写过的帖子' : `${profile.nickname} 的帖子`}</h2>
            </div>
            <span className="section-heading__count">
              {feed?.total ?? 0} 篇{isMe ? '，含仅自己可见' : ''}
            </span>
          </div>

          {feed?.items.length ? (
            <div className="post-list">
              {feed.items.map((post) => (
                <PostCard key={post.id} post={post} onChange={updatePost} />
              ))}
            </div>
          ) : (
            <EmptyState
              title={isMe ? '还没有写过帖子' : '暂时没有公开的帖子'}
              description={
                isMe
                  ? '可以从食堂、操场、图书馆里的一件小事写起。'
                  : '这位同学还没有发布公开内容，或者内容已设为仅自己可见。'
              }
              action={
                isMe ? (
                  <Link className="btn btn--primary btn--sm" to="/new">
                    写第一篇
                  </Link>
                ) : undefined
              }
            />
          )}

          {feed && feed.total > feed.pageSize ? (
            <Pagination
              page={page}
              totalPages={Math.ceil(feed.total / feed.pageSize)}
              onChange={(nextPage) => {
                const next = new URLSearchParams(params);
                next.set('page', String(nextPage));
                setParams(next);
                window.scrollTo(0, 0);
              }}
            />
          ) : null}
        </main>

        <aside className="profile-aside">
          <LikedTitles id={profile.id} isSelf={isMe} />
        </aside>
      </div>
    </div>
  );
}

function LikedTitles({ id, isSelf }: { id: number; isSelf: boolean }) {
  type Data = { page: number; hasMore: boolean; items: { id: number; title: string }[] };
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    setError('');
    void api.get<Data>(`/api/users/${id}/likes?page=${page}`).then((value) => {
      if (alive) setData(value);
    }).catch((caught) => { if (alive) setError(errorMessage(caught)); });
    return () => { alive = false; };
  }, [id, page]);
  return <section className="side-card">
    <h2><Heart size={16} /> {isSelf ? '你喜欢的帖子' : '喜欢过的帖子'}</h2>
    {error ? <p role="alert" className="form-error">{error}</p> : data?.page !== page ? <p role="status">加载中…</p> : (
      data.items.length ? <ul className="social-likes">{data.items.map((item) => (
        <li key={item.id}><Link to={`/post/${item.id}`}>{item.title}</Link></li>
      ))}</ul> : <p>暂无喜欢的帖子</p>
    )}
    {data?.page === page && (page > 1 || data.hasMore) && <nav className="social-pager" aria-label="喜欢的帖子分页">
      <button type="button" className="btn btn--ghost btn--sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
      <button type="button" className="btn btn--ghost btn--sm" disabled={!data.hasMore} onClick={() => setPage(page + 1)}>下一页</button>
    </nav>}
  </section>;
}
