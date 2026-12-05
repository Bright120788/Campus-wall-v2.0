import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';
import type { Meta } from './types';

const FALLBACK: Meta = {
  appName: '十一校园墙',
  schoolName: '北京市十一学校',
  disclaimer: {
    short: '本站是学生自发维护的非官方交流空间，内容不代表学校立场。',
    full: [
      '十一校园墙是学生自发维护的非官方交流空间，与北京市十一学校官方无关。',
      '站内内容由同学自行发布，仅代表发布者个人观点，不代表学校或本站立场。',
      '请尊重他人隐私，不得发布真实姓名、联系方式、住址等个人信息。',
      '如发现违规内容，欢迎使用举报功能；管理员会尽快核实处理。',
      '因使用本站产生的任何后果由使用者自行承担，请理性发言、友善交流。',
    ],
  },
  moderation: { enabled: false, provider: 'qwen3guard', model: '' },
  features: { emailWebhook: false, devEmailCodes: false, emailEnabled: false, demoAccounts: false },
  uploads: { maxBytes: 5 * 1024 * 1024, reportMaxImages: 3 },
};

const MetaContext = createContext<Meta>(FALLBACK);

export function MetaProvider({ children }: { children: ReactNode }) {
  const [meta, setMeta] = useState<Meta>(FALLBACK);

  useEffect(() => {
    let alive = true;
    api
      .get<Meta>('/api/meta')
      .then((value) => {
        if (alive) setMeta(value);
      })
      .catch(() => {
        // The fallback copy keeps the public shell usable if the API is down.
      });
    return () => {
      alive = false;
    };
  }, []);

  const value = useMemo(() => meta, [meta]);
  return <MetaContext.Provider value={value}>{children}</MetaContext.Provider>;
}

export function useMeta(): Meta {
  return useContext(MetaContext);
}
