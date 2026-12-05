import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, ImagePlus, MessageCircle, Package, Plus, X } from 'lucide-react';
import { api, errorMessage, queryString } from './api';
import { useAuth } from './auth';
import { Markdown, Modal, Spinner, formatDateTime } from './ui';
import './market.css';

type Product = {
  id: number; sellerId: number; sellerName: string; title: string; body: string;
  priceFen: number; tags: string[]; imageIds: string[]; visibility: 'public' | 'private';
  category: string; saleStatus: OrderStatus | null; saleBuyerOutcome: BuyerOutcome; saleResolution: string | null;
  buyerAvailable: boolean; handoffCompleted: boolean;
  canEdit: boolean; editReason: string | null; visibilityEditReason: string | null; canCompleteHandoff: boolean;
  canAppeal: boolean; moderationReason: string | null;
  restoreAppeal: { status: 'pending' | 'approved' | 'rejected'; reason: string | null } | null;
};
type OrderStatus = 'held' | 'nonreceipt' | 'disputed' | 'settled' | 'refunded';
type BuyerOutcome = 'received' | 'not_received' | null;
type Provider = { id: 'wechat' | 'alipay'; label: string; demo: true };
type Order = {
  id: number; productId: number; productTitle: string; priceFen: number; provider: Provider['id'];
  status: OrderStatus; resolution: string | null; decisionReason: string | null;
  buyerId: number; buyerName: string; sellerId: number; sellerName: string;
  settleAt: string; buyerOutcome: BuyerOutcome; appealDeadline: string | null;
  disputeReason: string | null; evidenceSubmitted: boolean;
  evidenceBody: string | null; evidenceIds: string[];
};
type RestoreAppeal = { id: number; productId: number; title: string; authorName: string; body: string; status: 'pending' | 'approved' | 'rejected'; reason: string | null };
type Page<T> = { items: T[]; next: number | null };
const fileUrl = (id: string) => `/api/files/${id}`;
const productUrl = (id: number) => `/market/product/${id}`;
const yuan = (fen: number) => `¥${(fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const categories = ['教材', '数码', '文具', '图书', '生活用品', '运动用品', '其他'];
const receiptText = (outcome: BuyerOutcome) => outcome === 'received' ? '交易完成，已收货' : outcome === 'not_received' ? '交易完成，未收货' : null;
const labels: Record<OrderStatus, string> = { held: '待确认收货', nonreceipt: '未收到货 · 已暂停结算', disputed: '申诉审核中', settled: '已结算（演示）', refunded: '未收到货 · 已退款（演示）' };
const adminRuling = (resolution: string | null) => resolution === 'admin_received' ? '管理员判定已签收' : resolution === 'admin_not_received' ? '管理员判定未收到货' : null;

function ErrorNote({ message }: { message: string }) {
  return message ? <p className="market-error" role="alert">{message}</p> : null;
}

function usePage<T extends { id: number }>(path: string) {
  const [items, setItems] = useState<T[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let canceled = false;
    setItems([]); setNext(null); setBusy(true); setError('');
    api.get<Page<T>>(path).then((data) => {
      if (!canceled) { setItems(data.items); setNext(data.next); }
    }).catch((failure) => { if (!canceled) setError(errorMessage(failure)); })
      .finally(() => { if (!canceled) setBusy(false); });
    return () => { canceled = true; };
  }, [path, revision]);
  async function more() {
    if (busy || !next) return;
    setBusy(true); setError('');
    try {
      const data = await api.get<Page<T>>(`${path}${path.includes('?') ? '&' : '?'}before=${next}`);
      setItems((current) => [...current, ...data.items]); setNext(data.next);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  return { items, next, busy, error, more, refresh: () => setRevision((value) => value + 1) };
}

function PrivateBadge({ appeal }: { appeal?: () => void }) {
  return appeal ? <button type="button" className="market-badge market-badge--warning market-badge--button" title="对处理有问题？申诉" onClick={appeal}>仅自己可见</button>
    : <span className="market-badge market-badge--warning">仅自己可见</span>;
}

function TradeBadge({ outcome, status }: { outcome: BuyerOutcome; status: OrderStatus | null }) {
  const text = receiptText(outcome) || (status === 'held' ? '交易中' : status === 'settled' ? '已结算（未确认收货）' : null);
  return text ? <span className={`market-badge${status === 'held' ? ' market-badge--warning' : ''}`}>{text}</span> : null;
}

function ProductTradeBadge({ product }: { product: Product }) {
  if (product.saleStatus) {
    const ruling = adminRuling(product.saleResolution);
    return <>
      <TradeBadge outcome={product.saleBuyerOutcome} status={product.saleStatus} />
      {product.saleStatus === 'nonreceipt' && <span className="market-badge">已暂停结算</span>}
      {product.saleStatus === 'disputed' && <span className="market-badge">申诉审核中</span>}
      {product.saleStatus === 'refunded' && <span className="market-badge">已退款下架</span>}
      {ruling && <span className="market-badge">{ruling}</span>}
    </>;
  }
  const text = product.handoffCompleted ? '线下交接已完成' : product.buyerAvailable ? '可交易' : null;
  return text ? <span className="market-badge">{text}</span> : null;
}

export function MarketPage() {
  const [params, setParams] = useSearchParams();
  const mine = params.get('mine') === '1';
  const tag = params.get('tag');
  const q = params.get('q') || '';
  const category = params.get('category') || '';
  const available = params.get('available') === '1';
  const [tagInput, setTagInput] = useState(tag || '');
  const [queryInput, setQueryInput] = useState(q);
  useEffect(() => { document.title = '交易 · 十一校园墙'; }, []);
  useEffect(() => { setTagInput(tag || ''); setQueryInput(q); }, [tag, q]);
  const path = `/api/market/products${queryString({ mine: mine ? 1 : undefined, tag, q, category, available: available ? 1 : undefined })}`;
  function updateFilters(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value); else next.delete(key);
    }
    setParams(next);
  }
  function filter(event: FormEvent) {
    event.preventDefault();
    updateFilters({ q: queryInput.trim(), tag: tagInput.trim().replace(/^#/, '').trim() });
  }
  return <main className="page-container market-page">
    <header className="market-head"><div><span className="eyebrow">CAMPUS MARKET</span><h1>校园交易</h1><p>让闲置物品在校园里找到新主人。交易为演示，不收取真实款项。</p></div>
      <div className="market-actions"><Link className="btn" to="/market/orders"><Package size={17} />我的订单</Link><Link className="btn btn--primary" to="/market/new"><Plus size={17} />发布商品</Link></div></header>
    <div className="market-toolbar">
      <div className="market-actions" aria-label="商品范围"><Link className={`btn btn--small ${!mine ? 'btn--primary' : ''}`} to="/market">逛市场</Link><Link className={`btn btn--small ${mine ? 'btn--primary' : ''}`} to="/market?mine=1">我的商品</Link></div>
      <form className="market-filters" onSubmit={filter}>
        <input type="search" aria-label="商品名称" value={queryInput} onChange={(event) => setQueryInput(event.target.value)} placeholder="按商品名称搜索" maxLength={100} />
        <select aria-label="商品分类" value={category} onChange={(event) => updateFilters({ category: event.target.value })}><option value="">全部分类</option>{categories.map((name) => <option key={name}>{name}</option>)}</select>
        <input aria-label="商品标签" value={tagInput} onChange={(event) => setTagInput(event.target.value)} placeholder="按商品标签筛选" maxLength={21} />
        <label><input type="checkbox" checked={available} onChange={(event) => updateFilters({ available: event.target.checked ? '1' : '' })} />只看可交易</label>
        <button className="btn btn--small">搜索</button>
        {(q || category || tag || available || queryInput || tagInput) && <button className="btn btn--small" type="button" onClick={() => { setQueryInput(''); setTagInput(''); setParams(mine ? { mine: '1' } : {}); }}>清除筛选</button>}
      </form>
    </div>
    <MarketCatalog key={path} path={path} mine={mine} />
  </main>;
}

function MarketCatalog({ path, mine }: { path: string; mine: boolean }) {
  const page = usePage<Product>(path);
  return <>
    <ErrorNote message={page.error} />
    {!page.items.length && (page.busy ? <Spinner /> : !page.error && <p className="market-empty">{mine ? '你还没有发布符合条件的商品。' : '暂无符合条件的商品。'}</p>)}
    <div className="market-grid">{page.items.map((product) => <article className="market-card" key={product.id}>
      <Link className="market-card__image" to={productUrl(product.id)} aria-label={`查看${product.title}`}><img loading="lazy" alt="" src={fileUrl(product.imageIds[0])} /></Link>
      <div className="market-card__summary"><div className="market-price">{yuan(product.priceFen)}</div><h2><Link to={productUrl(product.id)}>{product.title}</Link></h2><p>{product.sellerName}</p>
        <div className="market-actions">{product.visibility === 'private' && (product.canAppeal ? <Link className="market-badge market-badge--warning market-badge--button" to={`${productUrl(product.id)}#appeal`} title="对处理有问题？申诉">仅自己可见</Link> : <PrivateBadge />)}<ProductTradeBadge product={product} />
          <span className="market-badge">{product.category}</span>
          {product.tags.map((name) => <Link className="market-chip" key={name} to={`/market${queryString({ tag: name, mine: mine ? 1 : undefined })}`}>#{name}</Link>)}</div></div>
    </article>)}</div>
    {page.next && <button className="btn" type="button" disabled={page.busy} onClick={page.more}>加载更多</button>}
  </>;
}

function Gallery({ product }: { product: Product }) {
  const [index, setIndex] = useState(0);
  const total = product.imageIds.length;
  const selected = Math.min(index, total - 1);
  const shift = (offset: number) => setIndex((selected + total + offset) % total);
  return <div className="market-gallery" aria-label="商品图片">
    <div className="market-gallery__frame">
      {total > 0 && <img src={fileUrl(product.imageIds[selected])} alt={`${product.title}，第 ${selected + 1} 张照片，共 ${total} 张`} />}
      {total > 1 && <>
        <button className="market-gallery__prev" type="button" onClick={() => shift(-1)} aria-label="上一张"><ChevronLeft /></button>
        <button className="market-gallery__next" type="button" onClick={() => shift(1)} aria-label="下一张"><ChevronRight /></button>
        <span className="market-gallery__count" aria-live="polite">{selected + 1} / {total}</span>
      </>}
    </div>
    {total > 1 && <div className="market-gallery__thumbs">{product.imageIds.map((image, i) => <button key={image} type="button" aria-label={`查看第 ${i + 1} 张图片`} aria-pressed={i === selected} onClick={() => setIndex(i)}><img src={fileUrl(image)} alt="" /></button>)}</div>}
  </div>;
}

export function MarketProductPage() {
  const { id } = useParams();
  return <ProductDetail key={id} id={id || ''} />;
}

function ProductDetail({ id }: { id: string }) {
  const [product, setProduct] = useState<Product | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { hash } = useLocation();
  const [panel, setPanel] = useState<'buy' | 'appeal' | 'delete' | 'handoff' | null>(hash === '#appeal' ? 'appeal' : null);
  const [reason, setReason] = useState('');
  const [providers, setProviders] = useState<Provider[]>([]);
  const [provider, setProvider] = useState<Provider['id'] | ''>('');
  const { user } = useAuth();
  const navigate = useNavigate();
  const endpoint = `/api/market/products/${id}`;
  useEffect(() => {
    let ignore = false;
    api.get<{ product: Product }>(endpoint).then(({ product: value }) => {
      if (!ignore) { setProduct(value); document.title = `${value.title} · 校园交易`; }
    }).catch((failure) => { if (!ignore) setError(errorMessage(failure)); });
    return () => { ignore = true; };
  }, [endpoint]);
  async function handle(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await action(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  if (!product) return <main className="page-container market-page"><Link to="/market">← 返回交易</Link>{error ? <ErrorNote message={error} /> : <Spinner />}</main>;
  const item = product;
  const owner = user?.id === item.sellerId;
  return <main className="page-container market-page">
    <Link to="/market" className="market-back">← 返回交易</Link>
    <Gallery product={item} />
    <section className="market-panel market-detail">
      <div className="market-actions"><span className="market-price">{yuan(item.priceFen)}</span>
        {item.visibility === 'private' && <PrivateBadge appeal={owner && item.moderationReason ? () => { setError(''); setReason(''); setPanel('appeal'); } : undefined} />}
        <ProductTradeBadge product={item} />
        <Link className="market-chip" to={`/market${queryString({ category: item.category })}`}>{item.category}</Link>
      </div>
      <h1>{item.title}</h1><p className="market-meta">发布者：{item.sellerName}</p>
      <div className="market-actions">{item.tags.map((name) => <Link className="market-chip" key={name} to={`/market${queryString({ tag: name })}`}>#{name}</Link>)}</div>
      <Markdown imageIds={item.imageIds}>{item.body}</Markdown>
      {owner && item.moderationReason && <p>处理理由：{item.moderationReason}{item.restoreAppeal?.status === 'rejected' && ` · 申诉被驳回：${item.restoreAppeal.reason || '未填写理由'}`}</p>}
      {owner && item.editReason && <p className="market-meta">{item.editReason}</p>}
      {item.buyerAvailable && <p className="market-meta">{owner ? '与买家私信约定校内公共地点和时间，实际交接后再标记完成。' : '可先私信卖家，约定校内公共地点和时间，当面验货、交接。平台不收取款项。'}</p>}
      <div className="market-actions">
        {!owner && item.visibility === 'public' && <Link className={`btn ${item.buyerAvailable ? 'btn--primary' : ''}`} to={`/messages?userId=${item.sellerId}&productId=${item.id}`}><MessageCircle size={17} />{item.buyerAvailable ? '私信约交接' : '私信卖家'}</Link>}
        {!owner && item.buyerAvailable && <button type="button" className="btn" onClick={() => { setPanel('buy'); if (!providers.length) void handle(async () => { const data = await api.get<{ items: Provider[] }>('/api/market/providers'); setProviders(data.items); }); }}>体验模拟下单</button>}
        {owner && item.canEdit && <Link className="btn" to={`${productUrl(item.id)}/edit`}>编辑商品</Link>}
        {owner && item.canCompleteHandoff && <button type="button" className="btn" onClick={() => { setError(''); setPanel('handoff'); }}>标记线下交接完成</button>}
        {owner && (!item.saleStatus || ['settled', 'refunded'].includes(item.saleStatus)) && <button className="btn btn--danger-text" onClick={() => { setError(''); setPanel('delete'); }}>删除商品</button>}
      </div>
      {!panel && <ErrorNote message={error} />}
    </section>
    {user?.role === 'admin' && <form className="market-panel market-form" onSubmit={(event) => {
      event.preventDefault();
      void handle(async () => {
        const { product: updated } = await api.patch<{ product: Product }>(`/api/market/admin/products/${item.id}`, { visibility: item.visibility === 'private' ? 'public' : 'private', reason });
        setProduct(updated); setReason('');
      });
    }}><h2>商品管理</h2>{item.visibility === 'public' && <label className="field"><span>调整理由</span><input required maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
      <button className="btn" disabled={busy}>{item.visibility === 'private' ? '设为公开可见' : '设为仅自己可见'}</button></form>}
    <Modal open={panel === 'buy'} title="模拟付款" onClose={() => { if (!busy) setPanel(null); }}>
      <form className="market-form" onSubmit={(event) => {
        event.preventDefault(); void handle(async () => {
          const { order } = await api.post<{ order: Order }>('/api/market/orders', { productId: item.id, priceFen: item.priceFen, provider });
          navigate(`/market/orders#order-${order.id}`);
        });
      }}><p>「{item.title}」 · <strong>{yuan(item.priceFen)}</strong></p><p className="market-meta">不会打开支付页面、扣款或转账。演示款项将在收货确认后结算；付款后 15 天内可反馈未收到货。</p>
        <fieldset className="market-providers"><legend>选择模拟付款方式</legend>{providers.map((option) => <label key={option.id}><input required type="radio" name="provider" value={option.id} checked={provider === option.id} onChange={() => setProvider(option.id)} />{option.label}</label>)}</fieldset>
        <ErrorNote message={error} />{!providers.length && !busy && <button type="button" className="btn" onClick={() => void handle(async () => setProviders((await api.get<{ items: Provider[] }>('/api/market/providers')).items))}>重试加载付款方式</button>}
        <button className="btn btn--primary" disabled={busy || !provider}>确认模拟付款</button></form>
    </Modal>
    <Modal open={panel === 'appeal' && item.canAppeal} title="申请恢复公开" onClose={() => { if (!busy) setPanel(null); }}>
      {item.restoreAppeal?.status === 'pending' ? <p>已提交申请，等待管理员审核。</p> : <form className="market-form" onSubmit={(event) => {
        event.preventDefault(); void handle(async () => {
          await api.post(`${endpoint}/restore-appeals`, { body: reason });
          const refreshed = await api.get<{ product: Product }>(endpoint);
          setPanel(null); setReason(''); setProduct(refreshed.product);
        });
      }}><label className="field"><span>申诉说明（支持 Markdown）</span><textarea required maxLength={5000} value={reason} onChange={(event) => setReason(event.target.value)} rows={5} /></label>
        <ErrorNote message={error} /><button className="btn btn--primary" disabled={busy}>提交申请</button></form>}
    </Modal>
    <Modal open={panel === 'handoff'} title="标记线下交接完成？" onClose={() => { if (!busy) setPanel(null); }}>
      <p>请在物品实际交给对方后确认。确认后商品将不再可交易，无法撤销；此操作不创建订单，也不会扣款或转账。</p>
      <ErrorNote message={error} /><button type="button" className="btn btn--primary" disabled={busy} onClick={() => void handle(async () => {
        const { product: updated } = await api.post<{ product: Product }>(`${endpoint}/complete-handoff`, {});
        setProduct(updated); setPanel(null);
      })}>确认交接完成</button>
    </Modal>
    <Modal open={panel === 'delete'} title="删除商品？" onClose={() => { if (!busy) setPanel(null); }}>
      <p>商品将不再显示；历史订单不受影响。</p><ErrorNote message={error} /><button className="btn btn--danger" disabled={busy} onClick={() => void handle(async () => { await api.delete(endpoint); navigate('/market?mine=1', { replace: true }); })}>确认删除</button>
    </Modal>
  </main>;
}

type ImagePurpose = 'market_product' | 'market_evidence';
function MarketImages({ ids, onChange, purpose, max, disabled, onBusy }: { ids: string[]; onChange: (ids: string[]) => void; purpose: ImagePurpose; max: number; disabled?: boolean; onBusy: (busy: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function upload(files: File[]) {
    if (busy || disabled || !files.length) return;
    if (ids.length + files.length > max) { setError(`最多上传 ${max} 张图片。`); return; }
    const attached = [...ids];
    setBusy(true); onBusy(true); setError('');
    try {
      for (const file of files) {
        const form = new FormData(); form.append('file', file);
        const { id } = await api.upload<{ id: string }>(`/api/uploads?purpose=${purpose}`, form);
        attached.push(id);
      }
    } catch (failure) { setError(errorMessage(failure)); }
    finally { onChange(attached); setBusy(false); onBusy(false); }
  }
  return <div className="market-images">
    <div className="market-images__list">{ids.map((id, i) => <div key={id}><img src={fileUrl(id)} alt={`已上传图片 ${i + 1}`} /><button className="market-images__remove" type="button" aria-label={`移除图片 ${i + 1}`} disabled={busy || disabled} onClick={() => onChange(ids.filter((value) => value !== id))}><X size={14} /></button></div>)}</div>
    <label className="market-upload"><ImagePlus size={17} />{busy ? '正在上传…' : `上传图片（${ids.length}/${max}）`}<input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy || disabled || ids.length >= max} onChange={(event) => { const files = Array.from(event.target.files || []); event.target.value = ''; void upload(files); }} /></label>
    <ErrorNote message={error} />
  </div>;
}

export function MarketEditPage() {
  const { id } = useParams();
  return <ProductEditor key={id || 'new'} id={id} />;
}

function ProductEditor({ id }: { id?: string }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [price, setPrice] = useState('');
  const [tags, setTags] = useState(['']);
  const [category, setCategory] = useState('其他');
  const [visibility, setVisibility] = useState<Product['visibility']>('public');
  const [visibilityEditReason, setVisibilityEditReason] = useState<string | null>(null);
  const [blocked, setBlocked] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(Boolean(id));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  useEffect(() => {
    if (!id) return;
    let ignore = false;
    api.get<{ product: Product }>(`/api/market/products/${id}`).then(({ product }) => {
      if (ignore) return;
      if (!product.canEdit) { setBlocked(product.editReason || '此商品不可编辑。'); return; }
      setTitle(product.title); setBody(product.body); setPrice((product.priceFen / 100).toFixed(2));
      setTags(product.tags.length ? product.tags : ['']); setVisibility(product.visibility); setIds(product.imageIds);
      setCategory(product.category); setVisibilityEditReason(product.visibilityEditReason);
    }).catch((failure) => { if (!ignore) setBlocked(errorMessage(failure)); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [id]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || uploading || blocked || loading) return;
    if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(price.trim())) { setError('请输入有效的价格，最多保留两位小数。'); return; }
    const [whole, fraction = ''] = price.trim().split('.');
    const priceFen = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    const payload = { title, body, priceFen, category, visibility, imageIds: ids, tags: tags.map((tag) => tag.trim()).filter(Boolean) };
    if (!payload.tags.length) { setError('请填写至少 1 个商品标签。'); return; }
    setBusy(true); setError('');
    try {
      const result = id ? await api.patch<{ product: Product }>(`/api/market/products/${id}`, payload) : await api.post<{ product: Product }>('/api/market/products', payload);
      navigate(productUrl(result.product.id), { replace: true });
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  return <main className="page-container market-page"><Link to={id ? productUrl(Number(id)) : '/market'} className="market-back">← 返回</Link><h1>{id ? '编辑商品' : '发布商品'}</h1>
    {loading ? <Spinner /> : blocked ? <ErrorNote message={blocked} /> : <form className="market-panel market-form" onSubmit={submit}>
      <label className="field"><span>商品名称</span><input required minLength={2} maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="field"><span>商品介绍（Markdown）</span><textarea required maxLength={15000} rows={7} value={body} onChange={(event) => setBody(event.target.value)} /></label>
      <label className="field"><span>价格（元）</span><input required inputMode="decimal" placeholder="25.00" value={price} onChange={(event) => setPrice(event.target.value)} /></label>
      <label className="field"><span>商品分类</span><select value={category} onChange={(event) => setCategory(event.target.value)}>{categories.map((name) => <option key={name}>{name}</option>)}</select></label>
      <fieldset className="market-tag-fields"><legend>商品标签（1–5 个）</legend>
        {tags.map((tag, i) => <div className="market-tag-row" key={i}><input aria-label={`商品标签 ${i + 1}`} maxLength={21} placeholder={i === 0 ? '例如：九成新' : '填写标签'} value={tag} onChange={(event) => setTags(tags.map((value, index) => index === i ? event.target.value : value))} />
          {tags.length > 1 && <button type="button" className="btn btn--small" aria-label={`移除标签 ${i + 1}`} onClick={() => setTags(tags.filter((_, index) => index !== i))}>移除</button>}</div>)}
        {tags.length < 5 && <button type="button" className="btn btn--small" onClick={() => setTags([...tags, ''])}>添加标签</button>}
      </fieldset>
      <div className="field"><span>商品照片（至少 1 张，首图作为封面）</span><MarketImages ids={ids} onChange={setIds} max={8} purpose="market_product" disabled={busy} onBusy={setUploading} /></div>
      <label className="field"><span>可见性</span><select value={visibility} disabled={Boolean(visibilityEditReason)} onChange={(event) => setVisibility(event.target.value as Product['visibility'])}><option value="public">公开可见</option><option value="private">仅自己可见</option></select></label>
      {visibilityEditReason && <p className="market-meta">{visibilityEditReason} <Link to={`${productUrl(Number(id))}#appeal`}>查看申诉</Link></p>}
      <ErrorNote message={error} /><button className="btn btn--primary" disabled={busy || uploading || !ids.length}>{id ? '保存修改' : '发布商品'}</button>
    </form>}
  </main>;
}

function OrderEvidence({ order }: { order: Order }) {
  return <>
    {order.disputeReason && <div><h4>买家申诉说明</h4><Markdown>{order.disputeReason}</Markdown></div>}
    {order.evidenceBody && <div><h4>卖家交付证据（仅卖家和管理员可见）</h4><Markdown imageIds={order.evidenceIds}>{order.evidenceBody}</Markdown>
      <div className="market-evidence">{order.evidenceIds.map((id, index) => <a key={id} href={fileUrl(id)} target="_blank" rel="noreferrer"><img src={fileUrl(id)} alt={`查看交付证据 ${index + 1}`} loading="lazy" /></a>)}</div></div>}
    {order.decisionReason && <p className="market-meta">处理理由：{order.decisionReason}</p>}
  </>;
}

export function MarketOrdersPage() {
  const { hash } = useLocation();
  const match = /^#order-(\d+)$/.exec(hash);
  return <Orders key={match?.[1] || 'all'} selected={match?.[1]} />;
}

function Orders({ selected }: { selected?: string }) {
  const page = usePage<Order>('/api/market/orders');
  const [target, setTarget] = useState<Order | null>(null);
  const [error, setError] = useState('');
  const [updates, setUpdates] = useState<Record<number, Order>>({});
  const { user } = useAuth();
  useEffect(() => { document.title = '我的订单 · 校园交易'; }, []);
  useEffect(() => {
    if (!selected) return;
    let ignore = false;
    api.get<{ order: Order }>(`/api/market/orders/${selected}`).then(({ order }) => { if (!ignore) setTarget(order); })
      .catch((failure) => { if (!ignore) setError(errorMessage(failure)); });
    return () => { ignore = true; };
  }, [selected]);
  const items = target ? [target, ...page.items.filter((item) => item.id !== target.id)] : page.items;
  return <main className="page-container market-page"><Link to="/market" className="market-back">← 返回交易</Link><header className="market-head"><div><h1>我的订单</h1><p>所有付款、退款和结算均为模拟。</p></div></header>
    <ErrorNote message={error || page.error} />
    {!items.length && (page.busy ? <Spinner /> : !page.error && <p className="market-empty">暂无订单。</p>)}
    <div className="market-stack">{items.map((item) => <OrderCard key={item.id} order={updates[item.id] || item} buyer={item.buyerId === user?.id} onUpdate={(order) => setUpdates((current) => ({ ...current, [order.id]: order }))} />)}</div>
    {page.next && <button className="btn" type="button" disabled={page.busy} onClick={page.more}>加载更多</button>}
  </main>;
}

function OrderCard({ order, buyer, onUpdate }: { order: Order; buyer: boolean; onUpdate: (value: Order) => void }) {
  const [action, setAction] = useState<'receive' | 'nonreceipt' | 'evidence' | null>(null);
  const [body, setBody] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const awaitingEvidence = !buyer && ['nonreceipt', 'disputed'].includes(order.status) && !order.evidenceSubmitted;
  const deadline = order.appealDeadline ? Date.parse(order.appealDeadline) : null;
  const canSubmitEvidence = awaitingEvidence && deadline !== null && now < deadline;
  useEffect(() => {
    if (!awaitingEvidence || deadline === null) return;
    const current = Date.now();
    setNow(current);
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, deadline - current));
    return () => window.clearTimeout(timer);
  }, [awaitingEvidence, deadline]);
  const actionTitles = { receive: '确认收货', nonreceipt: '未收到货', evidence: '提交申诉与交付证据' };
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || uploading || !action) return;
    setBusy(true); setError('');
    try {
      const result = await api.post<{ order: Order }>(`/api/market/orders/${order.id}/action`, { action, body, imageIds: ids });
      onUpdate(result.order); setAction(null); setBody(''); setIds([]);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  const showAction = (next: NonNullable<typeof action>) => { setError(''); setAction(next); };
  return <article id={`order-${order.id}`} className="market-panel market-order"><div className="market-order__head"><h2><Link to={productUrl(order.productId)}>{order.productTitle}</Link></h2><span className="market-price">{yuan(order.priceFen)}</span></div>
    <p className="market-meta">订单 #{order.id} · {buyer ? `卖家 ${order.sellerName}` : `买家 ${order.buyerName}`} · {order.provider === 'wechat' ? '微信支付' : '支付宝'}（演示）</p>
    <div className="market-actions"><TradeBadge outcome={order.buyerOutcome} status={order.status} /><p><strong>{labels[order.status]}</strong>{order.status === 'held' && <span> · 自动确认：{formatDateTime(order.settleAt)}</span>}{order.resolution === 'timeout' && <span> · 到期自动结算，买家未确认收货</span>}{adminRuling(order.resolution) && <span> · {adminRuling(order.resolution)}</span>}</p></div>
    {order.status === 'held' && <p className="market-meta">请与对方私信约定校内公共地点和时间。买家实际拿到商品后，再确认收货。{!buyer && ' 请保留交付记录，避免照片包含无关个人信息。'}</p>}
    {awaitingEvidence && <p className="market-meta">{order.appealDeadline
      ? <>申诉截止：{formatDateTime(order.appealDeadline)}。{canSubmitEvidence ? '请在截止前提交交付证据。' : '申诉期限已过。'}</>
      : '此旧订单缺少未收货反馈时间，无法验证申诉期限，请联系管理员。'}</p>}
    <OrderEvidence order={order} />
    <div className="market-actions">
      {order.status === 'held' && <Link className="btn" to={`/messages?userId=${buyer ? order.sellerId : order.buyerId}&productId=${order.productId}`}><MessageCircle size={17} />私信约交接</Link>}
      {buyer && ['held', 'nonreceipt', 'disputed'].includes(order.status) && <button className="btn btn--primary" onClick={() => showAction('receive')}>确认收货</button>}
      {buyer && order.status === 'held' && <button className="btn" onClick={() => showAction('nonreceipt')}>未收到货</button>}
      {canSubmitEvidence && <button className="btn btn--primary" onClick={() => showAction('evidence')}>提交申诉</button>}
    </div>
    <Modal open={Boolean(action)} title={action ? actionTitles[action] : '订单操作'} onClose={() => { if (!busy && !uploading) setAction(null); }}>
      <form className="market-form" onSubmit={submit}>
        {action === 'receive' && <p>确认后订单将标记为已模拟结算。请在实际拿到商品后再确认。</p>}
        {action === 'nonreceipt' && <p>反馈后暂停自动模拟结算，并通知卖家。卖家可在反馈后 10 天内提交申诉和交付证据，由管理员审核处理。</p>}
        {action === 'evidence' && <><p>{canSubmitEvidence ? '请在申诉截止前填写说明并上传至少 1 张交付证据，管理员会据此审核。' : '申诉期限已过，无法提交。'}</p><label className="field"><span>申诉说明（Markdown）</span><textarea data-autofocus rows={6} required maxLength={5000} value={body} onChange={(event) => setBody(event.target.value)} /></label>
          <div className="field"><span>至少 1 张照片。证据仅对你和管理员可见。</span><MarketImages ids={ids} onChange={setIds} max={5} purpose="market_evidence" disabled={busy} onBusy={setUploading} /></div></>}
        <ErrorNote message={error} /><button className="btn btn--primary" disabled={busy || uploading || (action === 'evidence' && (!ids.length || !canSubmitEvidence))}>确认提交</button>
      </form>
    </Modal>
  </article>;
}

export function MarketAdminPanel() {
  const [done, setDone] = useState(false);
  const [kind, setKind] = useState<'orders' | 'appeals'>('orders');
  const url = `/api/market/admin/queue${queryString({ kind, done: done ? 1 : undefined })}`;
  return <section className="market-admin market-stack"><h2>交易争议与商品申诉</h2>
    <div className="market-actions"><button className={`btn btn--small ${kind === 'orders' ? 'btn--primary' : ''}`} onClick={() => setKind('orders')}>订单争议</button><button className={`btn btn--small ${kind === 'appeals' ? 'btn--primary' : ''}`} onClick={() => setKind('appeals')}>商品申诉</button><button className="btn btn--small" aria-pressed={done} onClick={() => setDone(!done)}>{done ? '查看待处理' : '查看已处理'}</button></div>
    <AdminQueue key={url} url={url} done={done} kind={kind} />
  </section>;
}

function AdminQueue({ url, done, kind }: { url: string; done: boolean; kind: 'orders' | 'appeals' }) {
  const page = usePage<Order | RestoreAppeal>(url);
  return <><ErrorNote message={page.error} />
    {!page.items.length && (page.busy ? <Spinner /> : !page.error && <p className="market-empty">暂无{done ? '已处理' : '待处理'}{kind === 'orders' ? '订单争议' : '商品申诉'}。</p>)}
    {page.items.map((item) => <AdminCase key={item.id} item={item} done={done} onSave={page.refresh} />)}
    {page.next && <button className="btn btn--small" disabled={page.busy} onClick={page.more}>加载更多</button>}
  </>;
}

function AdminCase({ item, done, onSave }: { item: Order | RestoreAppeal; done: boolean; onSave: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const order = 'productTitle' in item ? item : null;
  const appeal = 'body' in item ? item : null;
  async function decide(decision: string) {
    if (busy) return;
    if (decision !== 'approved' && !reason.trim()) { setError('请填写处理理由。'); return; }
    setBusy(true); setError('');
    try {
      await api.patch(`/api/market/admin/${order ? 'orders' : 'restore-appeals'}/${item.id}`, { decision, reason: reason.trim() });
      onSave();
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  return <article className="market-panel market-order">
    <h3><Link to={productUrl(item.productId)}>{order?.productTitle || appeal?.title}</Link></h3>
    {order && <><p className="market-meta">订单 #{order.id} · {order.buyerName} → {order.sellerName} · {labels[order.status]}</p><OrderEvidence order={order} />{!done && !order.evidenceSubmitted && <p>卖家尚未提交交付证据，不能判定确认签收。</p>}</>}
    {appeal && <><p className="market-meta">申诉人：{appeal.authorName} · {appeal.status === 'pending' ? '待审核' : appeal.status === 'approved' ? '已恢复公开' : '已驳回'}</p><Markdown>{appeal.body}</Markdown>{appeal.reason && <p>处理理由：{appeal.reason}</p>}</>}
    {!done && <div className="market-form"><label className="field"><span>处理理由{appeal ? '（驳回必填）' : ''}</span><textarea rows={2} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <ErrorNote message={error} /><div className="market-actions">{order ? <>
        <button className="btn btn--primary" disabled={busy || !order.evidenceSubmitted} onClick={() => void decide('received')}>确认签收</button>
        <button className="btn" disabled={busy} onClick={() => void decide('not_received')}>未收到货</button>
      </> : <><button className="btn btn--primary" disabled={busy} onClick={() => void decide('approved')}>同意恢复公开</button><button className="btn" disabled={busy} onClick={() => void decide('rejected')}>驳回</button></>}</div>
    </div>}
  </article>;
}
