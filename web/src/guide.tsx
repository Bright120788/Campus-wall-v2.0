import { useEffect } from 'react';
import { Link } from 'react-router-dom';

export function GuidePage() {
  useEffect(() => { document.title = '社区指南 · 十一校园墙'; }, []);
  return (
    <article className="page-container community-guide" aria-labelledby="guide-title">
      <header><h1 id="guide-title">社区指南</h1><p>发帖、私信和交易前，可以先看看这里的社区约定。</p></header>
      <section><h2>发帖与讨论</h2><p>就事论事，不攻击同学。发照片、截图或聊天记录前，先征得当事人同意；不要公开学号、联系方式、校园卡等个人信息。转述未经核实的消息时，请明确说明。</p></section>
      <section><h2>好友与私信</h2><p>从同学主页发消息或发送好友申请。遇到打扰可以屏蔽对方。系统会记录私信发送时间、双方与消息编号，通用管理日志不会复制私信正文。</p></section>
      <section><h2>校园交易</h2><p>如实填写商品状态与价格，不发布违禁品。线下交接选择安全、公开的地点，保留交接证据。目前支付和结算都是模拟，请勿上传真实收款码或转账。</p></section>
      <section><h2>举报与申诉</h2><p>发现违规内容可点击举报，说明原因并按需附图。如果自己的帖子或商品被限制公开，可从「仅自己可见」入口提出申诉，处理进度和结果可在系统提示查看。</p></section>
      <Link to="/disclaimer">查看免责声明</Link>
    </article>
  );
}
