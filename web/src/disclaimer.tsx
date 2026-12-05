import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  Flag,
  LockKeyhole,
  MailWarning,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useMeta } from './meta';

export function DisclaimerPage() {
  const meta = useMeta();

  return (
    <div className="page-container disclaimer-page">
      <Link className="back-link" to="/">
        <ArrowLeft size={15} /> 返回首页
      </Link>

      <header className="disclaimer-head">
        <span className="eyebrow">BEFORE YOU POST</span>
        <h1>免责声明与社区约定</h1>
        <p className="disclaimer-head__lead">
          十一校园墙是一个由学生自建、非学校官方的交流空间。我们希望你在这里被听见，也希望每个人都被善待。
        </p>
        <div className="disclaimer-head__meta">
          <span>
            <ShieldCheck size={14} /> 非官方学生项目
          </span>
          <span>
            <LockKeyhole size={14} /> 昵称公开，真名不公开
          </span>
          <span>最后更新：2026 年 12 月</span>
        </div>
      </header>

      <div className="disclaimer-layout">
        <article className="prose disclaimer-prose">
          {meta.disclaimer.full.map((paragraph, index) => (
            <section key={index}>
              <span className="prose-number">{String(index + 1).padStart(2, '0')}</span>
              <p>{paragraph}</p>
            </section>
          ))}
        </article>

        <aside className="disclaimer-aside">
          <section className="side-card">
            <h2>
              <UserCheck size={16} /> 发言之前
            </h2>
            <ul className="check-list">
              <li>不公开自己或他人的真实姓名、学号、住址、联系方式。</li>
              <li>不发布偷拍、聊天记录截图或未经同意的照片。</li>
              <li>就事论事，不针对个人进行辱骂或围攻。</li>
              <li>不确定的信息先核实，不把它当作事实传播。</li>
            </ul>
          </section>

          <section className="side-card">
            <h2>
              <Flag size={16} /> 看到问题时
            </h2>
            <p>
              每个帖子和评论都有「举报」入口。选择类型、写明理由，必要时附上截图。管理员会在后台逐条查看。
            </p>
          </section>

          <section className="side-card side-card--muted">
            <h2>
              <MailWarning size={16} /> 账号被抢注
            </h2>
            <p>如果你的学号被别人抢先注册，可以提交校园卡照片申诉。核实后管理员会注销该账号并清理其内容。</p>
            <Link className="text-link" to="/appeal">
              前往申诉 <ArrowLeft size={13} className="flip-x" />
            </Link>
          </section>

          <section className="side-card side-card--rules">
            <h2>
              <BookOpen size={16} /> 内容边界
            </h2>
            <p>
              涉及人身攻击、隐私泄露、色情、诈骗、违法交易或恶意冒充的内容会被删除；严重或反复违规的账号会被禁言或封禁。
            </p>
          </section>
        </aside>
      </div>

      <footer className="disclaimer-foot">
        <p>
          继续使用本站，即表示你已阅读并同意以上约定。若对处理结果有疑问，可在登录后联系管理员。
        </p>
        <div>
          <Link className="btn btn--ghost btn--sm" to="/">
            回到首页
          </Link>
          <Link className="btn btn--primary btn--sm" to="/register">
            注册账号
          </Link>
        </div>
      </footer>
    </div>
  );
}
