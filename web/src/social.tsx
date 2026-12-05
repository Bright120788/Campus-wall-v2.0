import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Bell, Camera, MessageCircle, Send } from 'lucide-react';
import { api, errorMessage, queryString } from './api';
import { useAuth } from './auth';
import { Avatar, ConfirmDialog, EmptyState, Modal, Spinner, formatDateTime, useToast } from './ui';
import './social.css';

export type Relationship = 'self' | 'none' | 'outgoing' | 'incoming' | 'friends' | 'blocked' | 'unavailable';
type Action = 'request' | 'accept' | 'remove' | 'block' | 'unblock';
type Contact = { id: number; nickname: string; avatarSeed: string; avatarId: string | null };
type ContactRow = Contact & { relationship: Relationship; unread: boolean };
type Page<T> = { items: T[]; page: number; hasMore: boolean };
type Notice = { id: number; title: string; body: string; href: string | null; createdAt: string; readAt: string | null };
const noticeEvent = 'wall:notifications-changed';
const dmEvent = 'wall:direct-messages-read';
const contactLabels: Record<Relationship, string> = {
  self: '', none: '', outgoing: '等待对方接受', incoming: '待接受的好友请求', friends: '好友',
  blocked: '已屏蔽', unavailable: '暂不可联系',
};

export function RelationshipActions({ id, value, onChange, showMessage = true }: {
  id: number; value: Relationship; onChange: (value: Relationship) => void; showMessage?: boolean;
}) {
  const { notify } = useToast();
  const viewer = useAuth().user;
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'block' | 'remove' | null>(null);
  const isMuted = viewer?.status === 'muted';
  async function change(action: Action) {
    setBusy(true);
    try {
      const data = await api.post<{ relationship: Relationship }>(`/api/social/users/${id}/relationship`, { action });
      onChange(data.relationship);
      setConfirm(null);
    } catch (error) {
      notify(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }
  if (value === 'self') return null;
  return (
    <div className="social-actions">
      {contactLabels[value] && <span className="social-status">{contactLabels[value]}</span>}
      {showMessage && !['blocked', 'unavailable'].includes(value) && (
        <Link className="btn btn--primary btn--sm" to={`/messages?userId=${id}`}><MessageCircle size={15} /> 私信</Link>
      )}
      {value === 'none' && <button className="btn btn--secondary btn--sm" disabled={busy || isMuted} onClick={() => void change('request')}>加好友</button>}
      {value === 'incoming' && <button className="btn btn--secondary btn--sm" disabled={busy || isMuted} onClick={() => void change('accept')}>接受好友请求</button>}
      {['incoming', 'outgoing', 'friends'].includes(value) && <button className="btn btn--ghost btn--sm" disabled={busy}
        onClick={() => value === 'friends' ? setConfirm('remove') : void change('remove')}>
        {value === 'friends' ? '解除好友' : value === 'incoming' ? '拒绝' : '撤回申请'}
      </button>}
      {value !== 'unavailable' && (value === 'blocked'
        ? <button className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void change('unblock')}>取消屏蔽</button>
        : <button className="btn btn--ghost btn--sm" disabled={busy} onClick={() => setConfirm('block')}>屏蔽私信</button>)}
      <ConfirmDialog open={!!confirm} title={confirm === 'block' ? '屏蔽私信' : '解除好友'}
        message={confirm === 'block' ? '屏蔽后，双方均不能发送新私信，已有好友关系或申请也会取消。旧消息仍可查看。' : '解除后，可以重新发起好友请求。'}
        confirmLabel={confirm === 'block' ? '屏蔽' : '解除'} danger busy={busy}
        onCancel={() => { if (!busy) setConfirm(null); }} onConfirm={() => { if (confirm) void change(confirm); }} />
    </div>
  );
}

export function AvatarEditor({ avatarId, onChange }: {
  avatarId?: string | null; onChange: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string>();
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>();
  const [zoom, setZoom] = useState(1);
  const [x, setX] = useState(50);
  const [y, setY] = useState(50);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const imageRef = useRef<HTMLImageElement>(null);
  const urlRef = useRef<string | undefined>(undefined);
  const saveRef = useRef(false);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);
  function resetImage() {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = undefined;
    setUrl(undefined);
    setDimensions(undefined);
  }
  const side = dimensions ? Math.min(dimensions.width, dimensions.height) / zoom : 0;
  const left = dimensions ? (dimensions.width - side) * x / 100 : 0;
  const top = dimensions ? (dimensions.height - side) * y / 100 : 0;
  async function setAvatar(useCrop: boolean) {
    if (saveRef.current) return;
    saveRef.current = true;
    setBusy(true);
    setError('');
    try {
      let id: string | null = null;
      if (useCrop) {
        const image = imageRef.current;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 384;
        const ctx = canvas.getContext('2d');
        if (!ctx || !image || !side) throw new Error('图片还没有加载完成。');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, 384, 384);
        ctx.drawImage(image, left, top, side, side, 0, 0, 384, 384);
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
          (value) => value ? resolve(value) : reject(new Error('无法裁剪这张图片。')), 'image/jpeg', 0.9,
        ));
        const form = new FormData();
        form.append('file', blob, 'avatar.jpg');
        id = (await api.upload<{ id: string }>('/api/uploads?purpose=avatar', form)).id;
      }
      await api.patch('/api/users/me/avatar', { avatarId: id });
      onChange(id);
      resetImage();
      setOpen(false);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      saveRef.current = false;
      setBusy(false);
    }
  }
  return <>
    <button className="btn btn--secondary btn--sm" type="button" onClick={() => { setOpen(true); setError(''); }}><Camera size={15} /> 更换头像</button>
    <Modal title="裁剪头像" description="选取正方形区域，照片不会被拉伸。" size="sm" open={open}
      onClose={() => { if (!saveRef.current) { resetImage(); setOpen(false); } }}
      footer={<>
        {avatarId && <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void setAvatar(false)}>恢复默认</button>}
        <button type="button" className="btn btn--primary" disabled={busy || !dimensions} onClick={() => void setAvatar(true)}>{busy ? '保存中…' : '保存裁剪'}</button>
      </>}>
      <div className="form-stack">
        <label className="field"><span className="field__label">选择图片</span>
          <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => {
            resetImage();
            setError('');
            const file = event.target.files?.[0];
            if (!file) return;
            if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 16 * 1024 * 1024) {
              setError('请选择不超过 16 MB 的 JPEG、PNG 或 WebP 图片。'); return;
            }
            setZoom(1); setX(50); setY(50);
            urlRef.current = URL.createObjectURL(file);
            setUrl(urlRef.current);
          }} />
        </label>
        {url && <div className="social-crop" aria-label="裁剪预览">
          <img key={url} src={url} alt="头像裁剪预览" ref={imageRef} onLoad={(event) => {
            const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
            if (!width || !height || width * height > 40_000_000) {
              setError('图片分辨率过大，请在缩小图片后重试。'); resetImage(); return;
            }
            setDimensions({ width, height });
          }} onError={() => { setError('无法读取这张图片。'); resetImage(); }}
            style={dimensions ? { width: `${dimensions.width / side * 100}%`, height: `${dimensions.height / side * 100}%`,
              left: `${-left / side * 100}%`, top: `${-top / side * 100}%` } : { visibility: 'hidden' }} />
        </div>}
        {dimensions && <div className="social-crop-controls">
          <label>缩放<input type="range" min="1" max="4" step="0.01" value={zoom} disabled={busy} onChange={(e) => setZoom(Number(e.target.value))} /></label>
          <label>左右<input type="range" value={x} disabled={busy || side >= dimensions.width} onChange={(e) => setX(Number(e.target.value))} /></label>
          <label>上下<input type="range" value={y} disabled={busy || side >= dimensions.height} onChange={(e) => setY(Number(e.target.value))} /></label>
        </div>}
        {error && <p role="alert" className="form-error">{error}</p>}
      </div>
    </Modal>
  </>;
}

function useUnread<T extends number | boolean>(userId: number | undefined, path: string, event: string) {
  const [count, setCount] = useState<{ userId: number; unread: T }>();
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    let request = 0;
    function refresh() {
      const attempt = ++request;
      void api.get<{ unread: T }>(path).then(({ unread }) => {
        if (alive && attempt === request && userId) setCount({ userId, unread });
      }).catch(() => {});
    }
    refresh();
    const interval = window.setInterval(() => { if (!document.hidden) refresh(); }, 30_000);
    window.addEventListener('focus', refresh);
    window.addEventListener(event, refresh);
    return () => {
      alive = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
      window.removeEventListener(event, refresh);
    };
  }, [userId, path, event]);
  return count?.userId === userId ? count?.unread : undefined;
}

export function SocialHeader() {
  const { user } = useAuth();
  const unread = useUnread<number>(user?.id, '/api/notifications/unread', noticeEvent) ?? 0;
  const unreadDm = useUnread<boolean>(user?.id, '/api/social/messages/unread', dmEvent);
  if (!user) return null;
  return <div className="social-header">
    <Link className="icon-btn social-header__link" to="/notifications" aria-label={unread ? `系统通知，${unread} 条未读` : '系统通知'} title="系统通知">
      <Bell size={19} aria-hidden="true" />{unread > 0 && <span className="social-header__count" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
    </Link>
    <Link className="icon-btn social-header__link" to="/messages" aria-label={unreadDm ? '私信，有未读消息' : '私信'} title="私信">
      <MessageCircle size={19} aria-hidden="true" />{unreadDm && <span className="social-unread-dot" aria-hidden="true" />}
    </Link>
  </div>;
}

export function NotificationsPage() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<(Page<Notice> & { unread: number })>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, reload] = useState(0);
  const { notify } = useToast();
  useEffect(() => { document.title = '系统通知 · 十一校园墙'; }, []);
  useEffect(() => {
    let alive = true;
    setError('');
    void api.get<Page<Notice> & { unread: number }>(`/api/notifications?page=${page}`).then((value) => {
      if (alive) setData(value);
    }).catch((caught) => { if (alive) setError(errorMessage(caught)); });
    return () => { alive = false; };
  }, [page, revision]);
  async function markRead(id?: number) {
    setBusy(true);
    try {
      await api.post('/api/notifications/read', id ? { id } : { all: true });
      window.dispatchEvent(new Event(noticeEvent));
      reload((value) => value + 1);
    } catch (caught) { notify(errorMessage(caught), 'error'); }
    finally { setBusy(false); }
  }
  return <div className="page-container social-page">
    <div className="section-heading">
      <div><h1>系统通知</h1>{data && <p className="social-status">{data.unread} 条未读</p>}</div>
      {!!data?.unread && <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void markRead()}>全部标为已读</button>}
    </div>
    {error ? <p role="alert" className="form-error">{error}</p> : data?.page !== page ? <Spinner /> : data.items.length ? (
      <ul className="social-notices">{data.items.map((item) => <li key={item.id} className={item.readAt ? undefined : 'is-unread'}>
        <div><h2>{item.title}</h2><p>{item.body}</p><time dateTime={item.createdAt}>{formatDateTime(item.createdAt)}</time></div>
        <div className="social-actions">
          {item.href && <Link className="btn btn--secondary btn--sm" to={item.href} onClick={() => { if (!item.readAt && !busy) void markRead(item.id); }}>查看</Link>}
          {!item.readAt && <button className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void markRead(item.id)}>标为已读</button>}
        </div>
      </li>)}</ul>
    ) : <EmptyState title="暂无系统通知" compact />}
    {data?.page === page && <PageButtons page={page} hasMore={data.hasMore} onChange={setPage} />}
  </div>;
}

function PageButtons({ page, hasMore, onChange }: { page: number; hasMore: boolean; onChange: (page: number) => void }) {
  if (page === 1 && !hasMore) return null;
  return <nav className="social-pager" aria-label="分页">
    <button className="btn btn--ghost btn--sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>上一页</button>
    <span>第 {page} 页</span>
    <button className="btn btn--ghost btn--sm" disabled={!hasMore} onClick={() => onChange(page + 1)}>下一页</button>
  </nav>;
}

type Product = { id: number; title: string | null };
type Message = { id: number; senderId: number; body: string; createdAt: string; product: Product | null };
type Conversation = { peer: Contact; relationship: Relationship; context: Product | null; items: Message[]; nextBefore: number | null; unreadThroughId: number | null };
const productPath = (id: number) => `/market/product/${id}`;
function messageHref(id: number, productId?: number | null) { return `/messages${queryString({ userId: id, productId })}`; }

function MessageThread({ peerId, productId, onSent }: { peerId: number; productId: number | null; onSent: () => void }) {
  const { user } = useAuth();
  const [data, setData] = useState<Conversation>();
  const [body, setBody] = useState('');
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [olderBusy, setOlderBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const area = useRef<HTMLDivElement>(null);
  const scrollBottom = useRef(true);
  const scrollHeightBeforeInsert = useRef<number | null>(null);
  const live = useRef(false);
  const readThrough = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const path = `/api/social/messages/${peerId}`;
  useEffect(() => {
    let alive = true;
    let request = 0;
    function fetchThread() {
      const attempt = ++request;
      void api.get<Conversation>(`${path}${queryString({ productId })}`).then((value) => {
        if (!alive || attempt !== request) return;
        if (!area.current || area.current.scrollHeight - area.current.scrollTop - area.current.clientHeight < 80) scrollBottom.current = true;
        setLoadError('');
        setData((current) => {
          if (!current?.items.length) return value;
          const oldest = value.items[0]?.id ?? 0;
          const retained = current.items.filter((item) => item.id < oldest);
          return { ...value, items: [...retained, ...value.items], nextBefore: retained.length ? current.nextBefore : value.nextBefore };
        });
        const throughId = value.unreadThroughId ?? 0;
        if (document.hidden || throughId <= readThrough.current) return;
        readThrough.current = throughId;
        void api.post<{ changed: boolean }>(`${path}/read`, { throughId }).then(({ changed }) => {
          if (changed) window.dispatchEvent(new Event(dmEvent));
        }).catch(() => {
          // Retry on refresh, but don't roll back a more recent acknowledgement.
          if (readThrough.current === throughId) readThrough.current = 0;
        });
      }).catch((caught) => { if (alive && attempt === request) setLoadError(errorMessage(caught)); });
    }
    fetchThread();
    const timer = window.setInterval(() => { if (!document.hidden) fetchThread(); }, 15_000);
    window.addEventListener('focus', fetchThread);
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener('focus', fetchThread); };
  }, [path, productId, refresh]);
  useEffect(() => {
    if (!data || !area.current) return;
    if (scrollHeightBeforeInsert.current !== null) {
      area.current.scrollTop += area.current.scrollHeight - scrollHeightBeforeInsert.current;
      scrollHeightBeforeInsert.current = null;
    } else if (scrollBottom.current) {
      area.current.scrollTop = area.current.scrollHeight;
    }
    scrollBottom.current = false;
  }, [data]);
  async function loadOlder() {
    if (!data?.nextBefore || olderBusy) return;
    setActionError('');
    setOlderBusy(true);
    try {
      const value = await api.get<Conversation>(`${path}${queryString({ before: data.nextBefore, productId })}`);
      if (live.current) {
        scrollHeightBeforeInsert.current = area.current?.scrollHeight ?? null;
        setData((current) => {
          if (!current) return current;
          const present = new Set(current.items.map((item) => item.id));
          return { ...current, nextBefore: value.nextBefore, items: [...value.items.filter((item) => !present.has(item.id)), ...current.items] };
        });
      }
    } catch (caught) { if (live.current) setActionError(errorMessage(caught)); }
    finally { if (live.current) setOlderBusy(false); }
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy || !body.trim() || !data || (productId && !data.context)) return;
    setActionError('');
    setBusy(true);
    try {
      const { item } = await api.post<{ item: Message }>(path, { body, productId: data.context?.id });
      if (live.current) {
        scrollBottom.current = true;
        setData((current) => current && !current.items.some(({ id }) => id === item.id) ? { ...current, items: [...current.items, item] } : current);
        setBody('');
        setRefresh((value) => value + 1);
        onSent();
      }
    } catch (caught) { if (live.current) { setActionError(errorMessage(caught)); setRefresh((value) => value + 1); } }
    finally { if (live.current) setBusy(false); }
  }
  if (!data) return loadError ? <p role="alert" className="form-error">{loadError}</p> : <Spinner label="加载会话" />;
  const cannotSend = ['blocked', 'unavailable'].includes(data.relationship) || user?.status === 'muted';
  return <section className="social-thread" aria-label="会话">
    <header>
      <Link to={`/u/${data.peer.id}`} className="social-contact"><Avatar nickname={data.peer.nickname} seed={data.peer.avatarSeed} avatarId={data.peer.avatarId} size={32} />{data.peer.nickname}</Link>
      <RelationshipActions id={peerId} value={data.relationship} showMessage={false}
        onChange={(relationship) => { setData((current) => current && { ...current, relationship }); setRefresh((value) => value + 1); }} />
    </header>
    <div className="social-messages" ref={area}>
      {data.nextBefore && <button className="btn btn--ghost btn--sm" disabled={olderBusy} onClick={() => void loadOlder()}>加载更早的私信</button>}
      {!data.items.length && <p className="social-status">还没有私信。</p>}
      {data.items.map((item) => <div key={item.id} className={`social-message${item.senderId === user?.id ? ' is-mine' : ''}`}>
        <div className="social-message__body">
          {item.product && (item.product.title === null ? <span className="social-product-link">关联商品已不可见</span>
            : <Link className="social-product-link" to={productPath(item.product.id)} title={item.product.title}>点击查看商品 · {item.product.title}</Link>)}
          <p>{item.body}</p>
        </div>
        <time dateTime={item.createdAt}>{formatDateTime(item.createdAt)}</time>
      </div>)}
    </div>
    {loadError && <p role="alert" className="form-error">{loadError}</p>}
    {actionError && <p role="alert" className="form-error">{actionError}</p>}
    {cannotSend ? <p className="social-status">{user?.status === 'muted' ? '禁言期间不能发送私信。' : '目前不能在此会话发送新私信。'}</p> :
      <form className="social-compose" onSubmit={send}>
        {data.context && <div className="social-actions"><Link to={productPath(data.context.id)}>正在聊：{data.context.title}</Link>
          <Link to={messageHref(peerId)}>结束商品话题</Link></div>}
        {productId && !data.context && <p className="form-error">此商品不可用。<Link to={messageHref(peerId)}>改为普通私信</Link></p>}
        <label className="field"><span className="field__label">私信内容</span><textarea rows={3} maxLength={2000} value={body}
          onChange={(e) => setBody(e.target.value)} placeholder="写一条私信…" disabled={busy || !!(productId && !data.context)} /></label>
        <div className="social-actions"><small>发送操作会留下审计记录。</small>
          <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !body.trim() || !!(productId && !data.context)}><Send size={14} /> 发送</button></div>
      </form>}
  </section>;
}

function RecipientSearch() {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<Contact[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function clearResults() {
    request.current?.abort();
    setItems(undefined);
    setError('');
    setBusy(false);
  }

  async function search(event: FormEvent) {
    event.preventDefault();
    const q = query.trim();
    if (!q || busy) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setItems(undefined);
    setError('');
    setBusy(true);
    try {
      const data = await api.get<{ items: Contact[] }>(`/api/social/recipients/search${queryString({ q })}`, { signal: controller.signal });
      if (!controller.signal.aborted) setItems(data.items);
    } catch (caught) {
      if (!controller.signal.aborted) setError(errorMessage(caught));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section className="social-recipient-search" aria-label="查找私信对象">
    <form onSubmit={search}>
      <label className="field"><span className="field__label">昵称或 UID</span>
        <input type="search" value={query} autoComplete="off" maxLength={64} placeholder="输入昵称或数字 UID"
          onChange={(event) => { setQuery(event.target.value); clearResults(); }} />
      </label>
      <button type="submit" className="btn btn--secondary btn--sm" disabled={busy || !query.trim()}>搜索</button>
    </form>
    {error && <p role="alert" className="form-error">{error}</p>}
    <p role="status" className="social-status">{busy ? '搜索中…' : items && (items.length ? `找到 ${items.length} 位同学，选择后打开私信。` : '没有找到可联系的同学。')}</p>
    {!!items?.length && <ul aria-label="搜索结果">{items.map((item) => <li key={item.id}>
      <Link className="social-contact" to={messageHref(item.id)} aria-label={`私信 ${item.nickname}（UID ${item.id}）`}
        onClick={() => { setQuery(''); clearResults(); }}>
        <Avatar nickname={item.nickname} seed={item.avatarSeed} avatarId={item.avatarId} size={32} />
        <span>{item.nickname}<small>UID {item.id}</small></span>
      </Link>
    </li>)}</ul>}
  </section>;
}

export function MessagesPage() {
  const [params] = useSearchParams();
  const { key } = useLocation();
  const { user } = useAuth();
  const peerId = positiveId(params.get('userId'));
  const productId = positiveId(params.get('productId'));
  const [category, setCategory] = useState<'messages' | 'connections'>('messages');
  const [page, setPage] = useState(1);
  const [contacts, setContacts] = useState<{ data: Page<ContactRow>; category: string }>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const onSent = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => { document.title = '私信 · 十一校园墙'; }, []);
  useEffect(() => {
    let alive = true;
    setError('');
    let request = 0;
    function refresh() {
      const attempt = ++request;
      void api.get<Page<ContactRow>>(`/api/social/contacts${queryString({ page, category })}`)
        .then((data) => { if (alive && attempt === request) { setContacts({ data, category }); setError(''); } })
        .catch((caught) => { if (alive && attempt === request) setError(errorMessage(caught)); });
    }
    refresh();
    const timer = window.setInterval(() => { if (!document.hidden) refresh(); }, 30_000);
    window.addEventListener(dmEvent, refresh);
    window.addEventListener('focus', refresh);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener(dmEvent, refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [category, page, key, revision]);
  const current = contacts?.category === category && contacts.data.page === page ? contacts.data : undefined;
  return <div className="page-container social-page">
    <div className="section-heading"><h1>私信</h1></div>
    <div className="social-inbox">
      <aside className="social-contacts">
        {user && <RecipientSearch key={user.id} />}
        <div className="social-actions" aria-label="私信分类">
          <button type="button" className="btn btn--ghost btn--sm" aria-pressed={category === 'messages'} onClick={() => { setCategory('messages'); setPage(1); }}>最近会话</button>
          <button type="button" className="btn btn--ghost btn--sm" aria-pressed={category === 'connections'} onClick={() => { setCategory('connections'); setPage(1); }}>好友与屏蔽</button>
        </div>
        {error ? <p role="alert" className="form-error">{error}</p> : !current ? <Spinner /> : !current.items.length ? (
          <p className="social-status">{category === 'messages' ? '暂无会话。搜索昵称或 UID 即可发起私信。' : '暂无好友、请求或已屏蔽用户。'}</p>
        ) : <ul>{current.items.map((item) => <li key={item.id}>
          <Link className="social-contact" to={messageHref(item.id)} aria-current={item.id === peerId ? 'page' : undefined}>
            <Avatar nickname={item.nickname} seed={item.avatarSeed} avatarId={item.avatarId} size={32} />
            <span>{item.nickname}{category === 'connections' && <small>{contactLabels[item.relationship]}</small>}</span>
            {item.unread && <span className="social-unread-dot" role="img" aria-label="有未读私信" />}
          </Link>
        </li>)}</ul>}
        {current && <PageButtons page={page} hasMore={current.hasMore} onChange={setPage} />}
      </aside>
      {peerId && peerId !== user?.id ? <MessageThread key={`${user?.id}-${peerId}-${productId}`} peerId={peerId} productId={productId} onSent={onSent} /> : <EmptyState title="请选择一段会话" compact />}
    </div>
  </div>;
}

function positiveId(raw: string | null) {
  const value = raw && /^\d+$/u.test(raw) ? Number(raw) : 0;
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}
