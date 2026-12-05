import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, HandHeart, MapPin, MessageCircle, Plus, Search, ShieldCheck } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage, queryString } from './api';
import { useAuth } from './auth';
import { Markdown, useToast } from './ui';
import './campus-services.css';

type Board = 'lost-found' | 'help';
type Status = 'open' | 'resolved';
type DraftImage = { key: string; file: File; uploadId?: string };
const MAX_LOST_IMAGES = 3;
const imageUrl = (id: string) => `/api/files/${encodeURIComponent(id)}`;
type Labels = Record<string, string>;
type Options = { categories: Labels; kinds?: Labels; areas?: Labels; timeSlots?: Labels };
type Entry = {
  id: number; category: string; title: string; body?: string; status: Status;
  kind?: string; area?: string; eventDate?: string; timeSlot?: string; imageIds?: string[];
  author: { id: number; nickname: string }; isOwner: boolean; feedPostId: number | null;
};
type List = { items: Entry[]; options: Options; hasMore: boolean };
type Detail = { item: Entry; options: Options };

const templates: Labels = {
  resources: '**科目 / 主题：**\n\n**需要的资料：**\n\n**已尝试的查找方式：**',
  borrow: '**想借的物品：**\n\n**需要的日期 / 时段：**\n\n**预计归还时间：**',
  teammates: '**活动 / 项目：**\n\n**希望队友负责：**\n\n**大致时间安排：**',
};

function OptionList({ labels }: { labels: Labels }) {
  return <>{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</>;
}

function DraftImagePreview({ file }: { file: File }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return src ? <img src={src} alt={file.name} /> : null;
}

function Editor({ board, options, onPublished, onCancel }: {
  board: Board; options: Options; onPublished: (entry: Entry) => void; onCancel: () => void;
}) {
  const loss = board === 'lost-found';
  const [category, setCategory] = useState('');
  const [kind, setKind] = useState('lost');
  const [images, setImages] = useState<DraftImage[]>([]);
  const nextImageKey = useRef(0);
  const [body, setBody] = useState('');
  const [preview, setPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' }).format(new Date());

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const form = new FormData(event.currentTarget);
    const syncToFeed = form.has('syncToFeed');
    setSubmitting(true);
    setError('');
    try {
      const imageIds: string[] = [];
      if (loss && kind === 'lost') {
        for (const image of images) {
          let uploadId = image.uploadId;
          if (!uploadId) {
            const payload = new FormData();
            payload.append('file', image.file);
            const { id } = await api.upload<{ id: string }>('/api/uploads?purpose=campus_lost', payload);
            uploadId = id;
            setImages((prev) => prev.map((draft) => draft.key === image.key ? { ...draft, uploadId: id } : draft));
          }
          imageIds.push(uploadId);
        }
      }
      const data = loss
        ? { category, kind, area: form.get('area'), eventDate: form.get('eventDate'), timeSlot: form.get('timeSlot'),
          syncToFeed, ...(kind === 'lost' && { imageIds }) }
        : { category, title: form.get('title'), body, syncToFeed };
      const { item } = await api.post<Detail>(`/api/campus-services/${board}`, data);
      onPublished(item);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="campus-board__panel campus-board__editor" onSubmit={publish}>
      <h2>{loss ? '登记失物信息' : '写一条求助'}</h2>
      <fieldset disabled={submitting}>
        <div className="campus-board__fields">
          {loss && <label>信息类型<select name="kind" required value={kind} onChange={(event) => {
            const value = event.currentTarget.value;
            setKind(value);
            if (value !== 'lost') setImages([]);
            setError('');
          }}><OptionList labels={options.kinds ?? {}} /></select></label>}
          <label>{loss ? '物品分类' : '求助分类'}<select required value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">请选择</option><OptionList labels={options.categories} />
          </select></label>
          {loss && <>
            <label>发现或遗失日期（北京时间）<input name="eventDate" type="date" required max={today} /></label>
            <label>大致时段<select name="timeSlot" defaultValue="unknown" required><OptionList labels={options.timeSlots ?? {}} /></select></label>
            <label>大致区域<select name="area" defaultValue="unknown" required><OptionList labels={options.areas ?? {}} /></select></label>
          </>}
        </div>
        {loss ? (kind === 'lost' ? <>
          <label>寻物图片（选填，最多 {MAX_LOST_IMAGES} 张）
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={images.length >= MAX_LOST_IMAGES}
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = '';
                if (!files.length) return;
                if (images.length + files.length > MAX_LOST_IMAGES) {
                  setError(`最多添加 ${MAX_LOST_IMAGES} 张图片。`);
                  return;
                }
                setError('');
                const selected = files.map((file) => ({ key: String(nextImageKey.current++), file }));
                setImages((prev) => [...prev, ...selected]);
              }} />
          </label>
          {images.length > 0 && <div className="campus-board__images" aria-label="待发布图片">
            {images.map((image, index) => <div key={image.key}>
              <DraftImagePreview file={image.file} />
              <button className="btn btn--sm" type="button" aria-label={`移除第 ${index + 1} 张图片`}
                onClick={() => { setImages((prev) => prev.filter((draft) => draft.key !== image.key)); setError(''); }}>移除</button>
            </div>)}
          </div>}
          <p className="campus-board__hint">图片仅在板块中向登录用户展示，不会同步到首页。请勿上传含姓名、证件号码、联系方式或精确地点的图片。</p>
        </> : (
          <p className="campus-board__hint">招领信息只展示分类、日期、时段和大致区域，不可附图。姓名、号码、精确地点以及用于辨认物品的特征，请在私信中核对。</p>
        )) : <>
          <label>标题<input name="title" required minLength={2} maxLength={80} placeholder="例如：借一把圆规，周四归还" /></label>
          <div className="campus-board__row">
            <button className="btn btn--sm" type="button" disabled={!templates[category] || body.trim().length > 0}
              onClick={() => setBody(templates[category])}>填入分类模板</button>
            <button className="btn btn--sm" type="button" aria-pressed={preview} onClick={() => setPreview(!preview)}>正文预览</button>
          </div>
          <label>求助详情（支持 Markdown 和 LaTeX）<textarea name="body" value={body} rows={7} required maxLength={5000}
            onChange={(event) => setBody(event.target.value)} placeholder="写清楚你需要什么、什么时候需要。线下交接方式可用私信商量。" /></label>
          {preview && <div className="campus-board__preview" aria-label="求助正文预览">{body.trim() ? <Markdown>{body}</Markdown> : <p>还没有填写正文。</p>}</div>}
          <p className="campus-board__hint">求助对登录用户可见。请勿公开真实姓名、学号或联系方式；交接细节请通过私信商量。</p>
        </>}
        <label className="campus-board__check"><input type="checkbox" name="syncToFeed" /> 同时发到首页信息流</label>
        <div className="campus-board__row">
          <button className="btn btn--primary" type="submit">{submitting ? '正在发布…' : '发布'}</button>
          <button className="btn" type="button" onClick={onCancel}>取消</button>
        </div>
      </fieldset>
      {error && <p className="campus-board__error" role="alert">{error}</p>}
    </form>
  );
}

function BoardPage({ board }: { board: Board }) {
  const loss = board === 'lost-found';
  const title = loss ? '失物招领' : '校园互助';
  const Icon = loss ? Search : HandHeart;
  const { user, isAdmin } = useAuth();
  const { notify } = useToast();
  const [search, setSearch] = useSearchParams();
  const entryId = search.get('entry');
  const category = search.get('category') ?? '';
  const status = search.get('status') ?? '';
  const page = Math.min(10_000, Math.max(1, Number.parseInt(search.get('page') ?? '1', 10) || 1));
  const apiBase = `/api/campus-services/${board}`;
  const [data, setData] = useState<(List & { request: string }) | null>(null);
  const [failure, setFailure] = useState<{ request: string; message: string } | null>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(false);
  const [working, setWorking] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const request = entryId ? `${apiBase}/${encodeURIComponent(entryId)}` : `${apiBase}${queryString({ category, status, page })}`;
  const current = data?.request === request ? data : null;
  const error = failure?.request === request ? failure.message : '';

  useEffect(() => {
    const controller = new AbortController();
    if (entryId) {
      void api.get<Detail>(request, { signal: controller.signal }).then(({ item, options }) => {
        if (!controller.signal.aborted) { setData({ items: [item], options, hasMore: false, request }); setFailure(null); }
      }).catch((err) => {
        if (!controller.signal.aborted) setFailure({ request, message: errorMessage(err) });
      });
    } else {
      void api.get<List>(request, { signal: controller.signal }).then((list) => {
        if (!controller.signal.aborted) { setData({ ...list, request }); setFailure(null); }
      }).catch((err) => {
        if (!controller.signal.aborted) setFailure({ request, message: errorMessage(err) });
      });
    }
    return () => controller.abort();
  }, [entryId, reload, request]);

  function setFilter(key: 'category' | 'status' | 'page', value: string) {
    const next = new URLSearchParams(search);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setSearch(next);
  }

  function published(entry: Entry) {
    setEditing(false);
    setSearch({ entry: String(entry.id) });
    notify(entry.feedPostId ? '已发布并同步到首页' : '已发布');
  }

  async function changeStatus(entry: Entry) {
    setWorking(entry.id);
    try {
      const nextStatus = entry.status === 'open' ? 'resolved' : 'open';
      const { item } = await api.patch<Detail>(`${apiBase}/${entry.id}/status`, { status: nextStatus });
      setData((prev) => prev?.request === request ? { ...prev, items: prev.items.flatMap((row) =>
        row.id !== item.id ? [row] : !entryId && status && item.status !== status ? [] : [item]) } : prev);
      setReload((value) => value + 1);
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setWorking(null);
    }
  }

  async function deleteEntry(entry: Entry) {
    setWorking(entry.id);
    try {
      await api.delete(`${apiBase}/${entry.id}`);
      setConfirmDelete(null);
      if (entryId) setSearch({});
      else setData((prev) => prev?.request === request ? { ...prev, items: prev.items.filter((row) => row.id !== entry.id) } : prev);
      setReload((value) => value + 1);
      notify('已撤下');
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setWorking(null);
    }
  }

  return (
    <div className="campus-board page-container">
      <header className="campus-board__header">
        <div>
          <span className="campus-board__eyebrow"><Icon size={16} /> 校园服务</span>
          <h1>{title}</h1>
          <p>{loss ? '遗失或捡到东西？登记基本线索，通过私信核对后归还。' : '在这里求资料、借物或找队友。接到帮助后，记得标为已解决。'}</p>
        </div>
        {!editing && current && user?.status === 'active' && <button className="btn btn--primary" type="button" onClick={() => setEditing(true)}><Plus size={16} /> {loss ? '登记失物' : '发布求助'}</button>}
      </header>
      {loss && <aside className="campus-board__privacy"><ShieldCheck size={18} aria-hidden="true" /><span>不要在信息流评论区公开失物特征、卡号或联系方式。请用私信辨认，线下交接优先选择公共场所。</span></aside>}
      {editing && current && <Editor board={board} options={current.options} onPublished={published} onCancel={() => setEditing(false)} />}
      {entryId && <div><Link className="btn btn--sm" to={`/${board}`}><ArrowLeft size={15} /> 返回板块</Link></div>}
      {error && <div className="campus-board__error" role="alert">{error} <button className="btn btn--sm" onClick={() => { setFailure(null); setReload((value) => value + 1); }}>重试</button></div>}
      {!current && !error && <p role="status">正在加载…</p>}
      {current && <>
        {!entryId && <div className="campus-board__filters" aria-label="信息筛选">
          <label>分类 <select value={category} onChange={(event) => setFilter('category', event.target.value)}><option value="">全部分类</option><OptionList labels={current.options.categories} /></select></label>
          <label>状态 <select value={status} onChange={(event) => setFilter('status', event.target.value)}>
            <option value="">全部状态</option><option value="open">进行中</option><option value="resolved">{loss ? '已找回 / 已归还' : '已解决'}</option>
          </select></label>
        </div>}
        {!current.items.length && <div className="campus-board__panel campus-board__empty">没有符合条件的信息。</div>}
        <div className="campus-board__list">
          {current.items.map((entry) => {
            const resolved = entry.status === 'resolved';
            const doneLabel = loss ? (entry.kind === 'found' ? '已归还' : '已找回') : '已解决';
            return <article key={entry.id} className="campus-board__panel campus-board__entry">
              <div className="campus-board__row">
                <span className={`campus-board__badge${resolved ? ' campus-board__badge--done' : ''}`}>{resolved ? doneLabel : '进行中'}</span>
                {!loss && <span className="campus-board__category">{current.options.categories[entry.category]}</span>}
              </div>
              <h2>{entryId ? entry.title : <Link to={`/${board}?entry=${entry.id}`}>{entry.title}</Link>}</h2>
              {loss && <p className="campus-board__facts"><time dateTime={entry.eventDate}>{entry.eventDate}</time> · {current.options.timeSlots?.[entry.timeSlot ?? '']} <span><MapPin size={14} aria-hidden="true" />{current.options.areas?.[entry.area ?? '']}</span></p>}
              {entry.kind === 'lost' && !!entry.imageIds?.length && <div className={`campus-board__images${entryId ? ' campus-board__images--detail' : ''}`} aria-label="寻物图片">
                {entry.imageIds.map((id, i) => <a key={id} href={imageUrl(id)} target="_blank" rel="noreferrer noopener">
                  <img src={imageUrl(id)} alt={`寻物图片 ${i + 1}`} loading="lazy" decoding="async" />
                </a>)}
              </div>}
              {!loss && entry.body && <Markdown compact={!entryId}>{entry.body}</Markdown>}
              <div className="campus-board__row campus-board__actions">
                <span className="campus-board__author">发布者：{entry.author.nickname}</span>
                {!entry.isOwner && !resolved && user?.status === 'active' && <Link className="btn btn--sm" to={`/messages?userId=${entry.author.id}`}><MessageCircle size={15} /> 私信发布者</Link>}
                {entry.feedPostId && <Link className="btn btn--sm" to={`/post/${entry.feedPostId}`}>查看信息流帖子</Link>}
                {entry.isOwner && (!resolved || user?.status === 'active') && <button className="btn btn--sm" type="button" disabled={working !== null} onClick={() => void changeStatus(entry)}>
                  <CheckCircle2 size={15} /> {resolved ? '重新开放' : `标为${doneLabel}`}
                </button>}
                {(entry.isOwner || isAdmin) && confirmDelete !== entry.id && <button className="btn btn--sm" type="button" disabled={working !== null} onClick={() => setConfirmDelete(entry.id)}>撤下</button>}
              </div>
              {confirmDelete === entry.id && <div className="campus-board__row campus-board__confirm">
                <span>撤下后无法恢复{entry.feedPostId ? '，同步帖子也会一起撤下' : ''}。</span>
                <button className="btn btn--sm" type="button" disabled={working !== null} onClick={() => void deleteEntry(entry)}>确认撤下</button>
                <button className="btn btn--sm" type="button" disabled={working !== null} onClick={() => setConfirmDelete(null)}>取消</button>
              </div>}
            </article>;
          })}
        </div>
        {!entryId && (page > 1 || current.hasMore) && <nav className="campus-board__row" aria-label="板块分页">
          <button className="btn btn--sm" disabled={page === 1} onClick={() => setFilter('page', String(page - 1))}>上一页</button>
          <span>第 {page} 页</span>
          <button className="btn btn--sm" disabled={!current.hasMore} onClick={() => setFilter('page', String(page + 1))}>下一页</button>
        </nav>}
      </>}
    </div>
  );
}

export function LostFoundPage() { return <BoardPage board="lost-found" />; }
export function HelpBoardPage() { return <BoardPage board="help" />; }
