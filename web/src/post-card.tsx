import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bookmark,
  Flag,
  MessageCircle,
  MoreHorizontal,
  Share2,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { api, errorMessage } from './api';
import type { Post } from './types';
import { PostVisibilityBadge } from './post-appeal';
import { Avatar, ReportDialog, Tag, relativeTime, useToast } from './ui';

type VoteResponse = {
  stats: Post['stats'];
  viewer: Post['viewer'];
};

type BookmarkResponse = {
  viewer: Post['viewer'];
  stats: Post['stats'];
};

export function PostCard({ post, onChange }: { post: Post; onChange?: (post: Post) => void }) {
  const { notify } = useToast();
  const [busyVote, setBusyVote] = useState(false);
  const [busyBookmark, setBusyBookmark] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const voted = post.viewer?.voted ?? 0;
  const bookmarked = post.viewer?.bookmarked ?? false;

  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [menuOpen]);

  async function vote(value: -1 | 1) {
    if (busyVote) return;
    const nextValue = voted === value ? 0 : value;
    setBusyVote(true);
    try {
      const data = await api.post<VoteResponse>(`/api/posts/${post.id}/vote`, { value: nextValue });
      onChange?.({
        ...post,
        stats: { ...post.stats, ...data.stats },
        viewer: { ...post.viewer!, ...data.viewer! },
      });
    } catch (error) {
      notify(errorMessage(error), 'error');
    } finally {
      setBusyVote(false);
    }
  }

  async function bookmark() {
    if (busyBookmark) return;
    setBusyBookmark(true);
    try {
      const data = await api.post<BookmarkResponse>(`/api/posts/${post.id}/bookmark`);
      onChange?.({
        ...post,
        stats: { ...post.stats, bookmarks: data.stats.bookmarks },
        viewer: { ...post.viewer!, ...data.viewer! },
      });
      notify(data.viewer?.bookmarked ? '已收藏，可在「我的收藏」中查看。' : '已取消收藏。', 'success');
    } catch (error) {
      notify(errorMessage(error), 'error');
    } finally {
      setBusyBookmark(false);
    }
  }

  async function share() {
    const url = `${window.location.origin}/post/${post.id}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: post.title, text: post.excerpt, url });
      } else {
        await navigator.clipboard.writeText(url);
        notify('链接已复制。', 'success');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      notify('分享失败，请稍后再试。', 'error');
    }
  }

  return (
    <article className="post-card">
      <div className="post-card__meta">
        <Link to={post.author ? `/u/${post.author.id}` : '#'} className="post-card__author">
          <Avatar
            nickname={post.author?.nickname || '已注销'}
            seed={post.author?.avatarSeed}
            avatarId={post.author?.avatarId}
            size={36}
          />
          <span>
            <strong>{post.author?.nickname || '已注销用户'}</strong>
            {post.author?.role === 'admin' ? <em className="role-badge">管理员</em> : null}
          </span>
        </Link>
        <span className="meta-dot" aria-hidden="true" />
        <time dateTime={post.createdAt} title={new Date(post.createdAt).toLocaleString('zh-CN')}>
          {relativeTime(post.createdAt)}
        </time>
        {post.visibility === 'private' ? (
          <PostVisibilityBadge key={post.id} postId={post.id} isAuthor={post.viewer?.isAuthor ?? false} />
        ) : null}
        <div className="post-card__more" ref={menuRef}>
          <button
            type="button"
            className="icon-btn icon-btn--subtle"
            onClick={() => setMenuOpen((value) => !value)}
            aria-label="更多操作"
            aria-expanded={menuOpen}
          >
            <MoreHorizontal size={17} />
          </button>
          {menuOpen ? (
            <div className="mini-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setReportOpen(true);
                }}
              >
                <Flag size={15} /> 举报
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  void share();
                }}
              >
                <Share2 size={15} /> 分享
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="post-card__content">
        <Link to={`/post/${post.id}`} className="post-card__title-link">
          <h2>{post.title}</h2>
        </Link>
        <p className="post-card__excerpt">{post.excerpt}</p>
      </div>

      {post.tags.length ? (
        <div className="post-card__tags">
          {post.tags.map((tag) => (
            <Link key={tag} to={`/?tag=${encodeURIComponent(tag)}`}>
              <Tag name={tag} />
            </Link>
          ))}
        </div>
      ) : null}

      <div className="post-card__actions">
        <button
          type="button"
          className={`action-btn action-btn--like ${voted === 1 ? 'is-active' : ''}`}
          onClick={() => void vote(1)}
          disabled={busyVote}
          aria-pressed={voted === 1}
          aria-label="喜欢"
        >
          <ThumbsUp size={17} />
          <span>{post.stats.likes || '喜欢'}</span>
        </button>
        <button
          type="button"
          className={`action-btn ${voted === -1 ? 'is-active action-btn--down' : ''}`}
          onClick={() => void vote(-1)}
          disabled={busyVote}
          aria-pressed={voted === -1}
          aria-label="踩"
        >
          <ThumbsDown size={17} />
          {post.stats.downvotes ? <span>{post.stats.downvotes}</span> : null}
        </button>
        <Link to={`/post/${post.id}#comments`} className="action-btn">
          <MessageCircle size={17} />
          <span>{post.stats.comments || '评论'}</span>
        </Link>
        <button
          type="button"
          className={`action-btn ${bookmarked ? 'is-active' : ''}`}
          onClick={() => void bookmark()}
          disabled={busyBookmark}
          aria-pressed={bookmarked}
        >
          <Bookmark size={17} fill={bookmarked ? 'currentColor' : 'none'} />
          <span>{post.stats.bookmarks || '收藏'}</span>
        </button>
        <button type="button" className="action-btn action-btn--share" onClick={() => void share()}>
          <Share2 size={17} />
          <span>分享</span>
        </button>
      </div>

      <ReportDialog
        open={reportOpen}
        targetType="post"
        targetId={post.id}
        targetLabel={post.title}
        onClose={() => setReportOpen(false)}
      />
    </article>
  );
}
